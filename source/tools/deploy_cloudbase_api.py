#!/usr/bin/env python3
"""部署 CloudBase 后端（Event Function + HTTP 访问服务）。

做四件事：
  1. 从 site/content.js 生成函数用的 content.json；
  2. 确保函数依赖已安装（Node 22+ 需要随包上传 node_modules）；
  3. 用 cloudbaserc 生成临时配置（环境变量含 API Key，只写到 .runtime/）；
  4. 部署 kb-api 并确保 /api 的 HTTP 访问服务存在，最后做一次健康检查。

用法：
    python docs/yondata-kb/tools/deploy_cloudbase_api.py
    python docs/yondata-kb/tools/deploy_cloudbase_api.py --env-id <envId>

前置：
  · tcb login 已完成；
  · 环境级 API Key 存在 .runtime/cloudbase-apikey.json（tcb env apikey create ... --json），
    或通过环境变量 CLOUDBASE_APIKEY 提供。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
KB = TOOLS.parent

# 本地私有栏目：不进入云端 content.json（版权/保密）
PRIVATE_PROJECTS = {"yuque-sd"}
PRIVATE_DOCS = {"笔试题-易盛信息科技-2026"}
ROOT = KB.parents[1]
FUNC_SRC = KB / "cloudbase" / "kb-api"
STAGING = ROOT / ".runtime" / "cloudbase-fn"
KEY_FILE = ROOT / ".runtime" / "cloudbase-apikey.json"
UID_FILE = ROOT / ".runtime" / "private-uid.txt"
PUBLISH_KEY_FILE = ROOT / ".runtime" / "kb-publish-key.txt"

FUNCTION_NAME = "kb-api"
API_PATH = "/api"
DEFAULT_ENV = "inquisitive-primate-d1b3efa9a374"
DEFAULT_API_BASE = "https://inquisitive-primate-d1b3efa9a374-1307997385.ap-shanghai.app.tcloudbase.com"


def run(cmd: list[str], cwd: Path | None = None) -> str:
    print("$", " ".join(cmd))
    if os.name == "nt":
        line = " ".join(f'"{c}"' if " " in c else c for c in cmd)
        proc = subprocess.run(
            line, cwd=str(cwd or ROOT), shell=True,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
    else:
        proc = subprocess.run(
            cmd, cwd=str(cwd or ROOT),
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
    out = (proc.stdout or "") + (proc.stderr or "")
    if proc.returncode != 0:
        sys.stderr.write(out)
        raise SystemExit(f"命令失败（{proc.returncode}）：{' '.join(cmd)}")
    return out


def load_key() -> str:
    key = os.environ.get("CLOUDBASE_APIKEY", "").strip()
    if key:
        return key
    if KEY_FILE.is_file():
        try:
            data = json.loads(KEY_FILE.read_text(encoding="utf-8"))
            return (data.get("data") or {}).get("ApiKey", "").strip()
        except Exception:
            pass
    raise SystemExit("缺少 API Key：先运行 tcb env apikey create kb-api-server --type api_key --expire 0 --json > .runtime/cloudbase-apikey.json，或设置 CLOUDBASE_APIKEY")


def write_content(env_id: str) -> None:
    raw = (KB / "site" / "content.js").read_text(encoding="utf-8").strip()
    payload = json.loads(raw.split("=", 1)[1].strip().rstrip(";"))
    private = set(PRIVATE_PROJECTS)
    removed = [slug for slug, d in payload.get("docs", {}).items()
               if d.get("project") in private or slug in PRIVATE_DOCS]
    for slug in removed:
        payload["docs"].pop(slug, None)
    gone = set(removed)
    groups = []
    for g in payload.get("groups", []):
        if g.get("project") in private:
            continue
        g["docs"] = [s for s in g.get("docs", []) if s not in gone]
        for sub in g.get("subgroups", []):
            sub["docs"] = [s for s in sub.get("docs", []) if s not in gone]
        g["subgroups"] = [sub for sub in g.get("subgroups", []) if sub.get("docs")]
        if g["docs"]:
            groups.append(g)
    payload["groups"] = groups
    payload["projects"] = [p for p in payload.get("projects", []) if p.get("id") not in private]
    if removed:
        stats = payload.setdefault("stats", {})
        stats["docCount"] = len(payload["docs"])
        stats["chars"] = sum(d.get("chars", 0) for d in payload["docs"].values())
        stats["mermaid"] = sum(d.get("mermaid", 0) for d in payload["docs"].values())
        stats["codeBlocks"] = sum(d.get("codeBlocks", 0) for d in payload["docs"].values())
    payload["envId"] = env_id
    (FUNC_SRC / "content.json").write_text(
        json.dumps(payload, ensure_ascii=False), encoding="utf-8"
    )
    print(f"content.json: {len(payload['docs'])} 篇文档")


def ensure_deps() -> None:
    if (FUNC_SRC / "node_modules" / "@cloudbase" / "node-sdk").is_dir():
        return
    npm = shutil.which("npm")
    if not npm:
        raise SystemExit("缺少 npm，无法安装函数依赖")
    run([npm, "install", "--omit=dev", "--no-audit", "--no-fund"], cwd=FUNC_SRC)


def load_allowed_uids() -> str:
    """私有内容白名单：环境变量优先，其次 .runtime/private-uid.txt。"""
    v = os.environ.get("KB_ALLOWED_UIDS", "").strip()
    if v:
        return v
    if UID_FILE.is_file():
        return UID_FILE.read_text(encoding="utf-8").strip()
    return ""


def load_publish_key() -> str:
    """发布密钥：环境变量优先，其次 .runtime/publish-key.txt，没有则生成并落盘。"""
    v = os.environ.get("KB_PUBLISH_KEY", "").strip()
    if v:
        return v
    if PUBLISH_KEY_FILE.is_file():
        k = PUBLISH_KEY_FILE.read_text(encoding="utf-8").strip()
        if k:
            return k
    import secrets
    k = secrets.token_urlsafe(18)
    PUBLISH_KEY_FILE.write_text(k + chr(10), encoding="utf-8")
    print(f"已生成发布密钥：{PUBLISH_KEY_FILE}")
    return k


def stage(env_id: str, key: str) -> None:
    if STAGING.is_dir():
        shutil.rmtree(STAGING)
    STAGING.mkdir(parents=True)
    cfg = {
        "envId": env_id,
        "functionRoot": ".",
        "functions": [{
            "name": FUNCTION_NAME,
            "handler": "index.main",
            "runtime": "Nodejs24.11",
            "timeout": 20,
            "envVariables": {"TCB_ENV": env_id, "CLOUDBASE_APIKEY": key, "ALLOWED_UIDS": load_allowed_uids(), "KB_PUBLISH_KEY": load_publish_key()},
        }],
    }
    (STAGING / "cloudbaserc.json").write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    shutil.copytree(
        FUNC_SRC, STAGING / FUNCTION_NAME,
        ignore=shutil.ignore_patterns("scf_bootstrap", ".git"),
    )


def deploy(env_id: str) -> None:
    tcb = shutil.which("tcb")
    if not tcb:
        raise SystemExit("缺少 tcb，请先 npm i -g @cloudbase/cli")
    run([tcb, "fn", "deploy", FUNCTION_NAME, "--cwd", str(STAGING), "--force", "-e", env_id])


def ensure_route(env_id: str) -> None:
    tcb = shutil.which("tcb")
    listing = run([tcb, "routes", "list", "-e", env_id])
    if API_PATH in listing and FUNCTION_NAME in listing:
        print(f"HTTP 访问服务已存在：{API_PATH} -> {FUNCTION_NAME}")
        return
    run([tcb, "service", "create", "-p", API_PATH.strip("/"), "-f", FUNCTION_NAME, "-e", env_id])


def health(env_id: str, api_base: str) -> None:
    url = api_base.rstrip("/") + API_PATH + "/health"
    try:
        with urllib.request.urlopen(url, timeout=20) as res:
            print(f"健康检查 {url} -> {res.status} {res.read().decode('utf-8', 'replace')[:120]}")
    except Exception as e:
        print(f"健康检查失败（稍后可重试）：{url} -> {e}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--env-id", default=os.environ.get("CLOUDBASE_ENV_ID", DEFAULT_ENV))
    ap.add_argument("--api-base", default=os.environ.get("CLOUDBASE_API_BASE", DEFAULT_API_BASE))
    args = ap.parse_args()

    key = load_key()
    write_content(args.env_id)
    ensure_deps()
    stage(args.env_id, key)
    deploy(args.env_id)
    ensure_route(args.env_id)
    health(args.env_id, args.api_base)
    print("后端部署完成。")


if __name__ == "__main__":
    main()
