#!/usr/bin/env python3
"""受限判题执行器（第 2 期，本地）。

支持 JavaScript（Node）与 Python；Java 需要本机安装 JDK，未安装时返回明确错误。
每次提交在独立临时目录执行，限制代码大小、用例数、输出与总时长；超时会杀掉进程树。

注意：这不是容器级沙箱。没有 Docker/nsjail 时，用户代码仍能访问本机文件与网络，
因此只建议在可信的本地个人环境使用，不要把 /api/judge 暴露到公网。
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

MAX_CODE = 20_000
MAX_TESTS = 20
MAX_OUTPUT = 20_000
MAX_TIME_MS = 5_000
MAX_TOTAL_MS = 20_000


class JudgeError(Exception):
    pass


def available_languages() -> list[str]:
    out = []
    if shutil.which("node"):
        out.append("javascript")
    if shutil.which("python") or shutil.which("python3"):
        out.append("python")
    if shutil.which("javac") and shutil.which("java"):
        out.append("java")
    return out


def _kill_tree(proc: subprocess.Popen) -> None:
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
        else:
            proc.kill()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _sandbox_env(cwd: str) -> dict:
    allow = [
        "PATH", "PATHEXT", "SystemRoot", "WINDIR", "COMSPEC", "OS",
        "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "APPDATA",
        "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "COMMONPROGRAMFILES",
    ]
    env = {k: os.environ[k] for k in allow if k in os.environ}
    env.update({
        "HOME": cwd, "TMP": cwd, "TEMP": cwd, "USERPROFILE": cwd,
        "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1",
        "NODE_NO_WARNINGS": "1",
    })
    return env


def _run(cmd: list[str], cwd: str, timeout_s: float) -> tuple[int, str, str]:
    proc = subprocess.Popen(
        cmd, cwd=cwd, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env=_sandbox_env(cwd),
    )
    try:
        out, err = proc.communicate(timeout=timeout_s)
        return proc.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        _kill_tree(proc)
        raise
    finally:
        if proc.poll() is None:
            _kill_tree(proc)


NODE_RUNNER = r'''
const fs = require("fs");
const vm = require("vm");
const cfg = JSON.parse(fs.readFileSync("tests.json", "utf8"));
const code = fs.readFileSync("solution.js", "utf8");
const result = { results: [] };
const sandbox = {
  console: { log() {}, error() {}, warn() {}, info() {} },
  JSON, Math, Array, Object, String, Number, Boolean, Map, Set, Date,
  RegExp, Error, TypeError, RangeError, parseInt, parseFloat, isNaN, isFinite,
};
vm.createContext(sandbox);
try {
  vm.runInContext(code, sandbox, { timeout: cfg.timeLimitMs });
} catch (e) {
  result.compile = String((e && e.message) || e);
  fs.writeFileSync("result.json", JSON.stringify(result));
  process.exit(0);
}
const fn = sandbox[cfg.entry];
if (typeof fn !== "function") {
  result.missing = cfg.entry;
  fs.writeFileSync("result.json", JSON.stringify(result));
  process.exit(0);
}
for (const t of cfg.tests) {
  const started = Date.now();
  try {
    const args = JSON.parse(t.input || "[]");
    const ret = fn.apply(null, Array.isArray(args) ? args : [args]);
    const got = JSON.stringify(ret);
    let expected = String(t.expected);
    try { expected = JSON.stringify(JSON.parse(t.expected)); } catch (e2) {}
    result.results.push({ ok: got === expected, got: got, expected: t.expected, ms: Date.now() - started });
  } catch (e) {
    result.results.push({ ok: false, error: String((e && e.message) || e), expected: t.expected, ms: Date.now() - started });
  }
}
fs.writeFileSync("result.json", JSON.stringify(result));
'''


PY_RUNNER = r'''
import io, json, sys, traceback

cfg = json.load(open("tests.json", encoding="utf-8"))
code = open("solution.py", encoding="utf-8").read()
result = {"results": []}
ns = {"__name__": "solution"}
try:
    with io.StringIO() as buf, __import__("contextlib").redirect_stdout(buf):
        exec(compile(code, "solution.py", "exec"), ns)
except SystemExit as e:
    result["compile"] = "代码调用了 exit()"
    json.dump(result, open("result.json", "w", encoding="utf-8"), ensure_ascii=False)
    sys.exit(0)
except Exception as e:
    result["compile"] = "%s: %s" % (type(e).__name__, e)
    json.dump(result, open("result.json", "w", encoding="utf-8"), ensure_ascii=False)
    sys.exit(0)

fn = ns.get(cfg["entry"])
if not callable(fn):
    result["missing"] = cfg["entry"]
    json.dump(result, open("result.json", "w", encoding="utf-8"), ensure_ascii=False)
    sys.exit(0)


def canon(v):
    try:
        return json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    except Exception:
        return str(v)


import time
for t in cfg["tests"]:
    started = time.time()
    try:
        args = json.loads(t.get("input") or "[]")
        if not isinstance(args, list):
            args = [args]
        ret = fn(*args)
        got = canon(ret)
        try:
            expected = canon(json.loads(t["expected"]))
        except Exception:
            expected = str(t["expected"]).strip()
        result["results"].append({"ok": got == expected, "got": got,
                                  "expected": t["expected"],
                                  "ms": int((time.time() - started) * 1000)})
    except Exception as e:
        result["results"].append({"ok": False, "error": "%s: %s" % (type(e).__name__, e),
                                  "expected": t.get("expected", ""),
                                  "ms": int((time.time() - started) * 1000)})

json.dump(result, open("result.json", "w", encoding="utf-8"), ensure_ascii=False)
'''


def run_submission(language: str, code: str, tests: list[dict], entry: str,
                   time_limit_ms: int = 1000) -> dict:
    language = (language or "").lower()
    if language in ("js", "node"):
        language = "javascript"
    if language not in ("javascript", "python", "java"):
        raise JudgeError("不支持的语言：" + language)
    if not isinstance(code, str) or not code.strip():
        raise JudgeError("代码为空")
    if len(code) > MAX_CODE:
        raise JudgeError("代码超过 %d 字符" % MAX_CODE)
    if not isinstance(tests, list) or not tests or len(tests) > MAX_TESTS:
        raise JudgeError("用例数量需在 1~%d 之间" % MAX_TESTS)
    if not entry or not isinstance(entry, str):
        raise JudgeError("缺少入口函数名")
    time_limit_ms = max(100, min(int(time_limit_ms or 1000), MAX_TIME_MS))
    for t in tests:
        if not isinstance(t, dict) or "input" not in t or "expected" not in t:
            raise JudgeError("用例格式不正确")

    if language == "java" and not (shutil.which("javac") and shutil.which("java")):
        raise JudgeError("本机没有安装 JDK，暂不能判 Java")

    langs = available_languages()
    if language not in langs:
        raise JudgeError("本机缺少 %s 运行时" % language)

    tmp = tempfile.mkdtemp(prefix="kb-judge-")
    started = time.time()
    try:
        cfg = {"entry": entry, "tests": tests, "timeLimitMs": time_limit_ms}
        Path(tmp, "tests.json").write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        if language == "javascript":
            Path(tmp, "solution.js").write_text(code, encoding="utf-8")
            Path(tmp, "runner.js").write_text(NODE_RUNNER, encoding="utf-8")
            timeout_s = min(MAX_TOTAL_MS / 1000, time_limit_ms / 1000 * len(tests) + 2)
            _run(["node", "runner.js"], tmp, timeout_s)
        elif language == "java":
            runner = Path(__file__).with_name("java_runner.java")
            if not runner.is_file():
                raise JudgeError("缺少 Java 判题器 java_runner.java")
            Path(tmp, "Solution.java").write_text(code, encoding="utf-8")
            Path(tmp, "Main.java").write_text(runner.read_text(encoding="utf-8"), encoding="utf-8")
            rc, out, err = _run(
                ["javac", "-encoding", "UTF-8", "-d", "classes", "Solution.java", "Main.java"], tmp, 20)
            if rc != 0:
                msg = (err or out or "编译失败")[-1500:]
                return {"ok": False, "error": "compile", "message": msg}
            timeout_s = min(MAX_TOTAL_MS / 1000, time_limit_ms / 1000 * len(tests) + 4)
            _run(["java", "-cp", "classes", "Main"], tmp, timeout_s)
        else:
            Path(tmp, "solution.py").write_text(code, encoding="utf-8")
            Path(tmp, "runner.py").write_text(PY_RUNNER, encoding="utf-8")
            timeout_s = min(MAX_TOTAL_MS / 1000, time_limit_ms / 1000 * len(tests) + 2)
            py = shutil.which("python") or shutil.which("python3")
            _run([py, "runner.py"], tmp, timeout_s)

        result_path = Path(tmp, "result.json")
        if not result_path.is_file():
            raise JudgeError("判题没有产出结果（可能超时或运行时异常）")
        raw = result_path.read_text(encoding="utf-8", errors="replace")
        if len(raw) > MAX_OUTPUT:
            raise JudgeError("判题输出过大")
        data = json.loads(raw)
        if data.get("compile"):
            return {"ok": False, "error": "compile", "message": data["compile"]}
        if data.get("missing"):
            return {"ok": False, "error": "missing_entry", "message": "没有找到入口函数 " + data["missing"]}
        results = data.get("results") or []
        passed = sum(1 for r in results if r.get("ok"))
        return {
            "ok": True,
            "language": language,
            "passed": passed,
            "total": len(results),
            "results": results,
            "elapsedMs": int((time.time() - started) * 1000),
        }
    except subprocess.TimeoutExpired:
        raise JudgeError("运行超时（%d ms/用例）" % time_limit_ms)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
