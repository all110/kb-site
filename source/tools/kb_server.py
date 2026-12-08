#!/usr/bin/env python3
"""本地知识库服务（kb-server）。

一个进程做三件事：

1. 托管站点      —— 把 site/ 当静态根目录，浏览器打开 http://127.0.0.1:8766/ 即可使用；
2. 模型管理      —— 配置、测试、切换大模型，密钥只写在本地 .runtime/ai-models.json（不进仓库）；
3. AI 转发       —— 把页面发来的 messages 转给当前选中的模型，绕开浏览器 CORS。

用法：

    python docs/yondata-kb/tools/kb_server.py

然后用浏览器打开 http://127.0.0.1:8766/ ，在「模型配置」页里添加模型即可。

可选环境变量：
    KB_SERVER_HOST   监听地址，默认 127.0.0.1（只允许本机访问）
    KB_SERVER_PORT   监听端口，默认 8766
    KB_AI_API_KEY    不写进配置文件时的兜底密钥；模型里填 env:KB_AI_API_KEY 引用它

只用 Python 3 标准库，不装任何依赖。
"""

from __future__ import annotations

import json
import os
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

try:
    import kb_agent
except ImportError:          # 从别的目录以模块方式导入时
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import kb_agent

AGENT = kb_agent.AgentService(kb_agent.SessionStore())

KB_DIR = Path(__file__).resolve().parent.parent      # docs/yondata-kb
SITE_DIR = KB_DIR / "site"
RUNTIME_DIR = KB_DIR / ".runtime"
CFG_FILE = RUNTIME_DIR / "ai-models.json"

HOST = os.environ.get("KB_SERVER_HOST", "127.0.0.1")
PORT = int(os.environ.get("KB_SERVER_PORT", "8766"))

MAX_BODY = 1024 * 1024
TIMEOUT = 90
TEST_TIMEOUT = 30

CTYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
}

_cfg_lock = threading.Lock()


# ---------------------------------------------------------------- 配置存储

def load_cfg() -> dict:
    if not CFG_FILE.exists():
        return {"models": [], "activeId": None}
    try:
        data = json.loads(CFG_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"models": [], "activeId": None}
    if not isinstance(data, dict):
        return {"models": [], "activeId": None}
    models = [m for m in (data.get("models") or []) if isinstance(m, dict) and m.get("id")]
    return {"models": models, "activeId": data.get("activeId")}


def save_cfg(cfg: dict) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    tmp = CFG_FILE.with_name(CFG_FILE.name + ".tmp")
    tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, CFG_FILE)
    try:
        os.chmod(CFG_FILE, 0o600)
    except OSError:
        pass


def mask_key(key: str) -> str:
    if not key:
        return ""
    if key.startswith("env:"):
        return key
    if len(key) <= 8:
        return "****"
    return key[:3] + "…" + key[-4:]


def resolve_key(model: dict) -> str:
    key = (model.get("apiKey") or "").strip()
    if key.startswith("env:"):
        return os.environ.get(key[4:], "").strip()
    return key


def public_model(m: dict) -> dict:
    key = (m.get("apiKey") or "").strip()
    return {
        "id": m.get("id"),
        "name": m.get("name") or m.get("model") or "未命名",
        "baseUrl": m.get("baseUrl") or "",
        "model": m.get("model") or "",
        "note": m.get("note") or "",
        "hasKey": bool(resolve_key(m)),
        "keyHint": mask_key(key),
        "fromEnv": key.startswith("env:"),
        "createdAt": m.get("createdAt") or "",
    }


def active_model(cfg: dict) -> dict | None:
    for m in cfg["models"]:
        if m.get("id") == cfg.get("activeId"):
            return m
    return cfg["models"][0] if cfg["models"] else None


# ---------------------------------------------------------------- 上游调用

class UpstreamError(Exception):
    pass


def call_upstream(model: dict, messages: list, *, max_tokens: int | None = None,
                  timeout: int = TIMEOUT, with_temperature: bool = True) -> dict:
    base = (model.get("baseUrl") or "").rstrip("/")
    name = model.get("model") or ""
    if not base:
        raise UpstreamError("没有填写接口地址（Base URL）")
    if not name:
        raise UpstreamError("没有填写模型名")
    key = resolve_key(model)

    body = {"model": name, "messages": messages}
    if with_temperature:
        body["temperature"] = 0.3
    if max_tokens:
        body["max_tokens"] = max_tokens

    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key

    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        raw = e.read()[:2000].decode("utf-8", "replace")
        detail = raw
        try:
            parsed = json.loads(raw)
            msg = parsed.get("error")
            if isinstance(msg, dict):
                msg = msg.get("message") or msg.get("code")
            detail = str(msg or parsed.get("message") or raw)[:400]
        except (ValueError, AttributeError):
            pass
        raise UpstreamError("上游返回 %s：%s" % (e.code, detail)) from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise UpstreamError("连不上上游（%s）：%s" % (base, e)) from None

    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise UpstreamError("上游返回的不是 JSON") from None

    try:
        choice = data["choices"][0]
        message = choice["message"]
    except (KeyError, IndexError, TypeError):
        raise UpstreamError("上游返回缺少 choices[0].message.content") from None

    content = message.get("content")
    reasoning = message.get("reasoning_content") or message.get("reasoning") or ""
    finish = choice.get("finish_reason")

    # 推理类模型（deepseek-r1 / deepseek-v4 等）会先花 token 在 reasoning_content 上。
    # max_tokens 卡得太小时，正文还是空的、finish_reason 就已经是 length——
    # 这种要报成「预算被思考用光」，而不是笼统的「内容为空」。
    if not isinstance(content, str) or not content.strip():
        if finish == "length" or reasoning:
            raise UpstreamError(
                "模型把 %s 个 token 全用在思考上了，正文没输出（finish_reason=%s）。"
                "这类推理模型需要更大的 max_tokens，或换一个非推理模型。"
                % (len(reasoning) or max_tokens or "?", finish or "未知")
            )
        raise UpstreamError("上游返回内容为空（finish_reason=%s）" % (finish or "未知"))

    return {"content": content, "model": data.get("model") or name,
            "usage": data.get("usage"), "reasoning": reasoning}


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "kb-server/1.0"
    protocol_version = "HTTP/1.1"

    # ---------- 基础设施 ----------

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[kb] " + (fmt % args) + "\n")

    def _origin(self) -> str | None:
        """返回可放行的 Origin；None 表示非浏览器请求；空串表示拒绝。

        Origin 为 "null" 是 file:// 页面和沙箱 iframe 共用的值，单看它分不出谁是谁，
        所以再配合 Sec-Fetch-Site：file:// 页面是 none，别家网页发来的会是
        cross-site / same-site，后者一律拒绝。
        """
        origin = self.headers.get("Origin")
        if origin is None:
            return None
        if origin.lower() == "null":
            site = (self.headers.get("Sec-Fetch-Site") or "").lower()
            return "" if site in ("cross-site", "same-site") else origin
        try:
            host = (urlsplit(origin).hostname or "").lower()
        except ValueError:
            return ""
        return origin if host in ("127.0.0.1", "localhost", "::1") else ""

    def _cors(self) -> None:
        origin = self._origin()
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Max-Age", "600")

    def _json(self, status: int, obj) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _err(self, status: int, msg: str) -> None:
        self._json(status, {"error": {"message": msg}})

    def _body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._err(413, "请求体为空或过大")
            return None
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._err(400, "请求体不是合法 JSON")
            return None
        if not isinstance(data, dict):
            self._err(400, "请求体必须是 JSON 对象")
            return None
        return data

    # ---------- 路由 ----------

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlsplit(self.path)
        path = parsed.path.rstrip("/") or "/"
        if path in ("/api/health", "/health"):
            cfg = load_cfg()
            act = active_model(cfg)
            return self._json(200, {
                "ok": True,
                "server": self.server_version,
                "configured": bool(act and resolve_key(act)),
                "model": act.get("model") if act else None,
            })
        if path == "/api/status":
            return self._status()
        if path == "/api/models":
            return self._list_models()
        if path == "/api/agent/sessions":
            return self._agent_sessions()
        if path == "/api/agent/session":
            q = parse_qs(parsed.query)
            return self._agent_session((q.get("id") or [""])[0])
        if path == "/api/agent/stream":
            q = parse_qs(parsed.query)
            return self._agent_stream((q.get("run") or [""])[0],
                                      int((q.get("from") or ["0"])[0] or 0))
        return self._static(path)

    def do_POST(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path.rstrip("/") or "/"

        if self._origin() == "":
            return self._err(403, "只接受本机页面发起的请求")

        if path in ("/api/rewrite", "/rewrite"):
            return self._rewrite()
        if path == "/api/models":
            return self._save_model()
        if path == "/api/models/active":
            return self._activate()
        if path == "/api/models/delete":
            return self._delete_model()
        if path == "/api/test":
            return self._test()
        if path == "/api/agent/chat":
            return self._agent_chat()
        if path == "/api/agent/abort":
            body = self._body()
            if body is None:
                return
            return self._json(200, {"ok": AGENT.abort(str(body.get("runId") or ""))})
        if path == "/api/agent/approve":
            body = self._body()
            if body is None:
                return
            ok = AGENT.resolve_approval(str(body.get("runId") or ""),
                                        str(body.get("callId") or ""),
                                        bool(body.get("allow")))
            return self._json(200, {"ok": ok})
        if path == "/api/agent/session":
            return self._agent_session_create()
        if path == "/api/agent/session/delete":
            body = self._body()
            if body is None:
                return
            return self._agent_session_delete(str(body.get("id") or ""))
        return self._err(404, "没有这个接口")

    # ---------- 静态文件 ----------

    def _static(self, path: str) -> None:
        rel = unquote(path.lstrip("/")) or "index.html"
        try:
            full = (SITE_DIR / rel).resolve()
            full.relative_to(SITE_DIR.resolve())
        except (ValueError, OSError):
            return self._not_found()
        if full.is_dir():
            full = full / "index.html"
        if not full.is_file():
            return self._not_found()

        try:
            data = full.read_bytes()
            st = full.stat()
        except OSError:
            return self._not_found()

        etag = '"%x-%x"' % (int(st.st_mtime), st.st_size)
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            return

        self.send_response(200)
        self.send_header("Content-Type", CTYPES.get(full.suffix.lower(), "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _not_found(self) -> None:
        body = ("<!doctype html><meta charset='utf-8'><title>404</title>"
                "<body style='font:15px system-ui;padding:48px;line-height:1.8'>"
                "<h1 style='font-size:20px'>404</h1>"
                "<p>没有这个路径。站点入口是 <a href='/'>/</a>，模型配置在 "
                "<a href='/models.html'>/models.html</a>。</p>").encode("utf-8")
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # ---------- 模型接口 ----------

    def _status(self) -> None:
        cfg = load_cfg()
        act = active_model(cfg)
        self._json(200, {
            "ok": True,
            "server": self.server_version,
            "host": HOST,
            "port": PORT,
            "modelCount": len(cfg["models"]),
            "configured": bool(act and act.get("baseUrl") and act.get("model")),
            "active": public_model(act) if act else None,
            "activeId": act.get("id") if act else None,
        })

    def _list_models(self) -> None:
        cfg = load_cfg()
        act = active_model(cfg)
        self._json(200, {
            "models": [public_model(m) for m in cfg["models"]],
            "activeId": act.get("id") if act else None,
        })

    def _save_model(self) -> None:
        body = self._body()
        if body is None:
            return

        name = str(body.get("name") or "").strip()
        base_url = str(body.get("baseUrl") or "").strip().rstrip("/")
        model_name = str(body.get("model") or "").strip()
        note = str(body.get("note") or "").strip()[:200]
        api_key = body.get("apiKey")
        api_key = None if api_key is None else str(api_key).strip()
        mid = str(body.get("id") or "").strip()

        if not model_name:
            return self._err(400, "模型名不能为空")
        if not base_url.startswith(("http://", "https://")):
            return self._err(400, "接口地址必须以 http:// 或 https:// 开头")
        if not name:
            name = model_name

        with _cfg_lock:
            cfg = load_cfg()
            exists = None
            if mid:
                exists = next((m for m in cfg["models"] if m.get("id") == mid), None)
            if mid and not exists:
                return self._err(404, "要修改的模型不存在")

            if exists is None:
                rec = {
                    "id": "m" + secrets.token_hex(4),
                    "name": name,
                    "baseUrl": base_url,
                    "model": model_name,
                    "apiKey": api_key or "",
                    "note": note,
                    "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
                }
                cfg["models"].append(rec)
                if not cfg.get("activeId"):
                    cfg["activeId"] = rec["id"]
            else:
                exists.update({"name": name, "baseUrl": base_url, "model": model_name, "note": note})
                # 留空表示沿用原密钥；填入掩码值也视为未修改
                if api_key and api_key != mask_key(exists.get("apiKey") or ""):
                    exists["apiKey"] = api_key
                rec = exists

            save_cfg(cfg)
            self._json(200, {
                "ok": True,
                "model": public_model(rec),
                "activeId": cfg.get("activeId"),
            })

    def _activate(self) -> None:
        body = self._body()
        if body is None:
            return
        mid = str(body.get("id") or "").strip()
        with _cfg_lock:
            cfg = load_cfg()
            rec = next((m for m in cfg["models"] if m.get("id") == mid), None)
            if rec is None:
                return self._err(404, "模型不存在")
            cfg["activeId"] = mid
            save_cfg(cfg)
        self._json(200, {"ok": True, "activeId": mid, "model": public_model(rec)})

    def _delete_model(self) -> None:
        body = self._body()
        if body is None:
            return
        mid = str(body.get("id") or "").strip()
        with _cfg_lock:
            cfg = load_cfg()
            before = len(cfg["models"])
            cfg["models"] = [m for m in cfg["models"] if m.get("id") != mid]
            if len(cfg["models"]) == before:
                return self._err(404, "模型不存在")
            if cfg.get("activeId") == mid:
                cfg["activeId"] = cfg["models"][0]["id"] if cfg["models"] else None
            save_cfg(cfg)
        self._json(200, {"ok": True, "activeId": cfg.get("activeId")})

    def _test(self) -> None:
        body = self._body()
        if body is None:
            return

        mid = str(body.get("id") or "").strip()
        if mid:
            cfg = load_cfg()
            rec = next((m for m in cfg["models"] if m.get("id") == mid), None)
            if rec is None:
                return self._err(404, "模型不存在")
        else:
            # 未保存时的临时测试
            rec = {
                "baseUrl": str(body.get("baseUrl") or "").strip(),
                "model": str(body.get("model") or "").strip(),
                "apiKey": str(body.get("apiKey") or "").strip(),
            }

        t0 = time.time()
        msgs = [{"role": "user", "content": "只回复两个字：在的"}]
        notes = []
        try:
            try:
                # 不要用小预算探测：推理模型会先花 token 思考，16 个 token 可能完全不够，
                # 于是「连通正常」被误判成「返回内容为空」。这里留足预算。
                out = call_upstream(rec, msgs, max_tokens=512, timeout=TEST_TIMEOUT)
            except UpstreamError as e:
                if "思考" not in str(e):
                    raise
                out = call_upstream(rec, msgs, max_tokens=2048, timeout=TEST_TIMEOUT)
                notes.append("这是推理模型：输出预算会先被思考占掉一部分，回复偏慢属于正常")

            if (not notes) and (out.get("usage") or {}).get("completion_tokens_details", {}).get("reasoning_tokens"):
                notes.append("该模型会先进行思考，回复比普通模型慢一些")
        except UpstreamError as e:
            msg = str(e)
            # 有的端点对推理模型不接受 temperature，直接把参数去掉重试一次
            if "temperature" in msg.lower() or "不支持" in msg:
                try:
                    out = call_upstream(rec, msgs, max_tokens=1024, timeout=TEST_TIMEOUT,
                                        with_temperature=False)
                    notes.append("该模型不接受 temperature 参数，已自动改为不传")
                except UpstreamError as e2:
                    return self._json(200, {"ok": False, "ms": int((time.time() - t0) * 1000),
                                            "error": str(e2)})
            else:
                return self._json(200, {"ok": False, "ms": int((time.time() - t0) * 1000),
                                        "error": msg})
        self._json(200, {
            "ok": True,
            "ms": int((time.time() - t0) * 1000),
            "model": out.get("model"),
            "reply": out["content"].strip()[:80],
            "usage": out.get("usage"),
            "note": "；".join(notes),
        })

    def _rewrite(self) -> None:
        body = self._body()
        if body is None:
            return

        messages = body.get("messages")
        if not isinstance(messages, list) or not messages:
            return self._err(400, "缺少 messages")

        cfg = load_cfg()
        mid = str(body.get("modelId") or "").strip()
        rec = None
        if mid:
            rec = next((m for m in cfg["models"] if m.get("id") == mid), None)
        if rec is None:
            rec = active_model(cfg)
        if rec is None:
            return self._err(400, "还没有配置模型：打开 /models.html 添加一个")

        try:
            out = call_upstream(rec, messages)
        except UpstreamError as e:
            msg = str(e)
            # 推理模型不认 temperature 的端点：去掉参数重试一次，用户不用自己猜
            if "temperature" in msg.lower():
                try:
                    out = call_upstream(rec, messages, with_temperature=False)
                except UpstreamError as e2:
                    return self._err(502, str(e2))
            else:
                return self._err(502, msg)

        self._json(200, {
            "content": out["content"],
            "model": out.get("model"),
            "usage": out.get("usage"),
            "modelName": rec.get("name"),
        })

    # ---------- Agent ----------

    def _agent_sessions(self) -> None:
        try:
            items = AGENT.sessions.list()
        except Exception as e:  # noqa: BLE001
            return self._err(500, "读取会话失败：%s" % e)
        self._json(200, {"sessions": [
            {"id": m["id"], "title": m.get("title") or "新对话",
             "updatedAt": m.get("updatedAt"), "createdAt": m.get("createdAt")}
            for m in items
        ]})

    def _agent_session(self, sid: str) -> None:
        if not sid:
            return self._err(400, "缺少 id")
        try:
            meta = AGENT.sessions.meta(sid)
            entries = AGENT.sessions.entries(sid)
        except kb_agent.ToolError:
            return self._err(404, "会话不存在")
        except Exception as e:  # noqa: BLE001
            return self._err(500, "读取会话失败：%s" % e)
        self._json(200, {"id": sid, "title": meta.get("title"), "entries": entries})

    def _agent_session_create(self) -> None:
        body = self._body()
        if body is None:
            return
        title = str(body.get("title") or "新对话")
        meta = AGENT.sessions.create(title)
        self._json(200, {"ok": True, "session": meta})

    def _agent_session_delete(self, sid: str) -> None:
        if not sid:
            return self._err(400, "缺少 id")
        try:
            AGENT.sessions.delete(sid)
        except Exception as e:  # noqa: BLE001
            return self._err(500, "删除失败：%s" % e)
        self._json(200, {"ok": True})

    def _agent_chat(self) -> None:
        body = self._body()
        if body is None:
            return
        text = str(body.get("text") or "").strip()
        if not text:
            return self._err(400, "消息不能为空")

        sid = str(body.get("sessionId") or "").strip()
        try:
            if not sid:
                sid = AGENT.sessions.create(text[:40])["id"]
            else:
                AGENT.sessions.meta(sid)
        except kb_agent.ToolError:
            return self._err(404, "会话不存在")

        context = str(body.get("context") or "")[:12000]
        try:
            run = AGENT.start(sid, text,
                              model_id=(body.get("modelId") or None),
                              context=context)
        except Exception as e:  # noqa: BLE001
            return self._err(500, "启动失败：%s" % e)
        self._json(200, {"ok": True, "sessionId": sid, "runId": run.id})

    def _agent_stream(self, run_id: str, since: int) -> None:
        """SSE：把 run 的事件实时推给页面，直到 done/error/aborted。"""
        run = AGENT.get_run(run_id) if run_id else None
        if not run:
            return self._err(404, "运行不存在或已过期")

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self._cors()
        self.end_headers()
        self.close_connection = True

        cursor = max(0, since)
        idle = 0.0
        hard_stop = time.time() + 900
        try:
            while True:
                batch = run.since(cursor)
                if batch:
                    for ev in batch:
                        chunk = "data: " + json.dumps(ev, ensure_ascii=False) + "\n\n"
                        self.wfile.write(chunk.encode("utf-8"))
                    self.wfile.flush()
                    cursor += len(batch)
                    idle = 0.0
                elif run.done:
                    break
                else:
                    idle += 0.1
                    if idle > 20:
                        self.wfile.write(b": ping\n\n".encode("utf-8"))
                        self.wfile.flush()
                        idle = 0.0
                    time.sleep(0.1)
                if time.time() > hard_stop:
                    break
            self.wfile.write(("data: " + json.dumps(
                {"type": "end", "status": run.status, "seq": cursor}, ensure_ascii=False) + "\n\n").encode("utf-8"))
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


def main() -> int:
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    act = active_model(load_cfg())
    print("kb-server 已启动： http://%s:%d/   （Ctrl+C 停止）" % (HOST, PORT))
    print("  站点      http://%s:%d/" % (HOST, PORT))
    print("  模型配置  http://%s:%d/models.html" % (HOST, PORT))
    if act:
        print("  当前模型  %s（%s）" % (act.get("name") or act.get("model"), act.get("model")))
    else:
        print("  当前模型  未配置 —— 先在模型配置页添加一个")
    print("  配置文件  %s（本地，不进仓库）" % CFG_FILE)
    if HOST not in ("127.0.0.1", "localhost", "::1"):
        print("  ! 监听地址不是本机，同网段其他人也能访问这个服务。", file=sys.stderr)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
