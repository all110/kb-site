#!/usr/bin/env python3
"""本地 AI 改写代理（可选）。

为什么需要它：浏览器里的页面直接调用第三方大模型接口，经常被 CORS 拦死，
而且把 API Key 放在 localStorage 里也不合适。这个小代理只做一件事——
把页面发来的 {model, messages} 原样转给一个 OpenAI 兼容接口，再把结果带
CORS 头返回给浏览器。

用法（Windows / macOS / Linux 通用）：

    export KB_AI_BASE_URL="https://api.openai.com/v1"   # 或任意兼容端点
    export KB_AI_API_KEY="sk-..."
    python docs/yondata-kb/tools/ai_proxy.py

可选环境变量：
    KB_AI_MODEL       默认模型名（页面没传 model 时用）
    KB_AI_HOST        监听地址，默认 127.0.0.1
    KB_AI_PORT        监听端口，默认 8766
    KB_AI_ALLOW       允许的来源，逗号分隔；默认 * 仅监听本机时可接受

只用 Python 3 标准库，不装任何依赖。
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_URL = os.environ.get("KB_AI_BASE_URL", "").rstrip("/")
API_KEY = os.environ.get("KB_AI_API_KEY", "")
MODEL = os.environ.get("KB_AI_MODEL", "")
HOST = os.environ.get("KB_AI_HOST", "127.0.0.1")
PORT = int(os.environ.get("KB_AI_PORT", "8766"))
ALLOW = os.environ.get("KB_AI_ALLOW", "*")

MAX_BODY = 256 * 1024
TIMEOUT = 90


def cors(handler: BaseHTTPRequestHandler) -> None:
    handler.send_header("Access-Control-Allow-Origin", ALLOW)
    handler.send_header("Access-Control-Allow-Headers", "Content-Type")
    handler.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
    handler.send_header("Access-Control-Max-Age", "600")


class Handler(BaseHTTPRequestHandler):
    server_version = "kb-ai-proxy/1.0"

    def log_message(self, fmt: str, *args) -> None:  # 安静一点
        sys.stderr.write("[proxy] " + (fmt % args) + "\n")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        cors(self)
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path.rstrip("/") == "/health":
            body = json.dumps({
                "ok": True,
                "configured": bool(BASE_URL and API_KEY),
                "model": MODEL or None,
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            cors(self)
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def do_POST(self) -> None:  # noqa: N802
        if self.path.rstrip("/") != "/rewrite":
            self.send_error(404)
            return
        if not (BASE_URL and API_KEY):
            self._json(500, {"error": {"message": "代理未配置：请设置 KB_AI_BASE_URL 与 KB_AI_API_KEY"}})
            return

        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._json(413, {"error": {"message": "请求体为空或过大"}})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"error": {"message": "请求体不是合法 JSON"}})
            return

        messages = payload.get("messages")
        if not isinstance(messages, list) or not messages:
            self._json(400, {"error": {"message": "缺少 messages"}})
            return

        upstream = {
            "model": payload.get("model") or MODEL,
            "messages": messages,
            "temperature": 0.3,
        }
        if not upstream["model"]:
            self._json(400, {"error": {"message": "没有可用的模型名：请在页面设置里填写，或设置 KB_AI_MODEL"}})
            return

        req = urllib.request.Request(
            BASE_URL + "/chat/completions",
            data=json.dumps(upstream).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + API_KEY,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as e:
            detail = e.read()[:500].decode("utf-8", "replace")
            self._json(502, {"error": {"message": "上游返回 %s：%s" % (e.code, detail)}})
            return
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            self._json(504, {"error": {"message": "连不上上游：%s" % e}})
            return

        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(502, {"error": {"message": "上游返回的不是 JSON"}})
            return

        # 只回传页面需要的那一个字段，别的都不透传
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            self._json(502, {"error": {"message": "上游返回缺少 choices[0].message.content"}})
            return

        self._json(200, {
            "content": content,
            "model": data.get("model"),
            "usage": data.get("usage"),
        })

    def _json(self, status: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        cors(self)
        self.end_headers()
        self.wfile.write(body)


def main() -> int:
    if not BASE_URL or not API_KEY:
        print("提示：KB_AI_BASE_URL / KB_AI_API_KEY 未设置，代理会启动但改写接口返回 500。", file=sys.stderr)
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print("kb-ai-proxy 已启动： http://%s:%d/rewrite   （Ctrl+C 停止）" % (HOST, PORT))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
