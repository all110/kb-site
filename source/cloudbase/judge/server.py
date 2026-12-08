#!/usr/bin/env python3
"""云托管判题服务：包装 judge_runner 为 HTTP 接口。

环境变量：
  PORT             端口，默认 8080
  KB_JUDGE_TOKEN   访问令牌；设置后要求请求头 X-Judge-Token 匹配
  KB_JUDGE_ORIGIN  允许的浏览器来源（CORS），例如线上站点域名；留空则允许 *
"""
from __future__ import annotations

import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import judge_runner

PORT = int(os.environ.get("PORT", "8080"))
TOKEN = os.environ.get("KB_JUDGE_TOKEN", "")
ORIGIN = os.environ.get("KB_JUDGE_ORIGIN", "").rstrip("/")
MAX_BODY = 200_000

_sem = threading.BoundedSemaphore(2)
_hits: dict[str, list[float]] = {}
_lock = threading.Lock()


def _rate_ok(ip: str, limit: int = 30, window: float = 60.0) -> bool:
    now = time.time()
    with _lock:
        arr = [t for t in _hits.get(ip, []) if now - t < window]
        if len(arr) >= limit:
            _hits[ip] = arr
            return False
        arr.append(now)
        _hits[ip] = arr
        return True


class Handler(BaseHTTPRequestHandler):
    server_version = "KBJudge/1.0"

    def _cors(self) -> None:
        origin = self.headers.get("Origin", "")
        if ORIGIN and origin == ORIGIN:
            allow = origin
        elif ORIGIN:
            allow = ORIGIN
        else:
            allow = "*"
        self.send_header("Access-Control-Allow-Origin", allow)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Judge-Token")

    def _json(self, data: dict, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAX_BODY:
                return {}
            data = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] in ("/", "/health", "/api/judge/health"):
            return self._json({"ok": True, "languages": judge_runner.available_languages()})
        return self._json({"ok": False, "error": "not_found"}, 404)

    def do_POST(self):
        if self.path.split("?")[0] != "/api/judge":
            return self._json({"ok": False, "error": "not_found"}, 404)
        if TOKEN and (self.headers.get("X-Judge-Token") or "") != TOKEN:
            return self._json({"ok": False, "error": "unauthorized", "message": "判题令牌不正确"}, 401)
        ip = self.client_address[0] if self.client_address else "?"
        if not _rate_ok(ip):
            return self._json({"ok": False, "error": "rate_limit", "message": "判题太频繁，请稍后再试"}, 429)
        data = self._body()
        if not _sem.acquire(timeout=5):
            return self._json({"ok": False, "error": "busy", "message": "判题队列已满，请稍后再试"}, 503)
        try:
            result = judge_runner.run_submission(
                str(data.get("language") or ""),
                str(data.get("code") or ""),
                data.get("tests") or [],
                str(data.get("entry") or ""),
                int(data.get("timeLimitMs") or 1000),
            )
        except judge_runner.JudgeError as e:
            return self._json({"ok": False, "error": "judge", "message": str(e)}, 400)
        except Exception as e:
            return self._json({"ok": False, "error": "internal", "message": str(e)}, 500)
        finally:
            _sem.release()
        return self._json(result)

    def log_message(self, fmt, *args):
        return


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    print("judge service on :%d, languages=%s" % (PORT, judge_runner.available_languages()))
    srv.serve_forever()
