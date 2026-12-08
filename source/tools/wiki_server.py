#!/usr/bin/env python3
"""求职知识库 — 前后端分离版后端服务（参考 PandaWiki 的前后端分层）。

后端职责：
  · 启动时从 docs/* 读取 Markdown，构建文档、导航、检索索引；
  · 通过 /api/* 提供文档、导航、搜索、问答检索、阅读进度、评论；
  · 阅读进度与评论存本机 SQLite（.runtime/wiki.db），不写回 Markdown；
  · 同端口托管 site/ 静态资源，开发时一条命令即可。

用法：
    python docs/yondata-kb/tools/wiki_server.py            # http://127.0.0.1:8766/
    python docs/yondata-kb/tools/wiki_server.py --port 9000
    python docs/yondata-kb/tools/wiki_server.py --check    # 只校验内容，不启动

静态发布（GitHub Pages）不走本服务：前端检测到 /api 不可用时自动回退到
content.js + localStorage，因此 dist 仍然可以纯静态托管。
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.parse
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kb_groups import PROJECTS, SECTIONS  # noqa: E402
import judge_runner  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]        # di-workspace
KB_DIR = Path(__file__).resolve().parents[1]      # docs/yondata-kb
SITE_DIR = KB_DIR / "site"
RUNTIME_DIR = ROOT / ".runtime"
DB_PATH = RUNTIME_DIR / "wiki.db"
EXCLUDE = {"README", "导航", "简历经历介绍"}

BRAND = {
    "name": "后端知识库",
    "subtitle": "YonData · 数据引擎 · 在线编程",
    "description": "项目介绍、面试题库、算法框架与通用技术知识，一个可检索、可续学的离线知识库。",
}


# ---------------------------------------------------------------- 内容加载
def proj_dirs(proj: dict) -> list[str]:
    return proj.get("dirs") or [proj["dir"]]


def src_dir(name: str) -> Path:
    return ROOT / "docs" / name


def first_h1(text: str) -> str | None:
    for line in text.splitlines():
        m = re.match(r"^#\s+(.+)$", line)
        if m:
            return m.group(1).strip()
    return None


def count_fenced(text: str, lang: str) -> int:
    return len(re.findall(rf"^```{lang}\s*$", text, flags=re.M))


def strip_markdown(md: str) -> str:
    """粗粒度去标记，用于检索与摘要，不追求与渲染完全一致。"""
    s = re.sub(r"```.*?```", " ", md, flags=re.S)
    s = re.sub(r"`([^`]*)`", r"\1", s)
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", s)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"^#{1,6}\s*", "", s, flags=re.M)
    s = re.sub(r"[>*_~|-]{1,}", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def headings_of(md: str) -> list[dict]:
    out = []
    for line in md.splitlines():
        m = re.match(r"^(#{1,4})\s+(.*)$", line)
        if m:
            out.append({"level": len(m.group(1)), "text": m.group(2).strip()})
    return out


def html_plain(text: str) -> str:
    text = re.sub(r"<(script|style)[^>]*>[\s\S]*?</\1>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def html_title(text: str) -> str | None:
    m = re.search(r"<h1[^>]*>([\s\S]*?)</h1>", text, flags=re.I) or re.search(r"<title[^>]*>([\s\S]*?)</title>", text, flags=re.I)
    return html_plain(m.group(1)) if m else None


def html_headings(text: str) -> list[dict]:
    out = []
    for m in re.finditer(r"<h([2-4])[^>]*>([\s\S]*?)</h\1>", text, flags=re.I):
        label = html_plain(m.group(2))
        if label:
            out.append({"level": int(m.group(1)), "text": label})
    return out


def build_content() -> dict:
    rows = []
    for proj in PROJECTS:
        for sec_key, _sec_title, _icon in SECTIONS:
            for sub_title, slugs in proj["sections"].get(sec_key, []):
                for slug in slugs:
                    rows.append((proj["id"], sec_key, sub_title, slug))

    docs: dict[str, dict] = {}
    total_chars = total_mermaid = total_code = 0
    proj_by_id = {p["id"]: p for p in PROJECTS}

    for pid, sec_key, sub_title, slug in rows:
        proj = proj_by_id[pid]
        dirs = [src_dir(d) for d in proj_dirs(proj)]
        path = next(
            (b / (slug + ext) for ext in (".md", ".html") for b in dirs if (b / (slug + ext)).is_file()),
            None,
        )
        if path is None:
            continue
        text = path.read_text(encoding="utf-8")
        is_html = path.suffix.lower() == ".html"
        if is_html:
            n_mmd = len(re.findall(r'<pre[^>]*class="[^"]*mermaid', text, flags=re.I))
            n_code = max(0, len(re.findall(r"<pre\b", text, flags=re.I)) - n_mmd)
            plain = html_plain(text)
            title = html_title(text) or slug
            heads = html_headings(text)
        else:
            n_mmd = count_fenced(text, "mermaid")
            n_code = count_fenced(text, "") - n_mmd
            plain = strip_markdown(text)
            title = first_h1(text) or slug
            heads = headings_of(text)
        docs[slug] = {
            "slug": slug,
            "title": title,
            "body": text,
            "plain": plain,
            "headings": heads,
            "chars": len(plain),
            "mermaid": n_mmd,
            "codeBlocks": n_code,
            "readMinutes": max(1, round(len(plain) / 400)),
            "source": "docs/%s/%s%s" % (path.parent.name, slug, path.suffix),
            "format": "html" if is_html else "md",
            "project": pid,
            "projectName": proj["name"],
            "projectSub": proj["subtitle"],
            "section": sec_key,
            "subgroup": sub_title,
        }
        total_chars += len(plain)
        total_mermaid += n_mmd
        total_code += n_code

    groups = []
    for proj in PROJECTS:
        for sec_key, sec_title, icon in SECTIONS:
            subs = proj["sections"].get(sec_key) or []
            slugs = [s for _t, items in subs for s in items if s in docs]
            if not slugs:
                continue
            groups.append({
                "id": "%s--%s" % (proj["id"], sec_key),
                "title": (proj.get("sectionTitles") or {}).get(sec_key) or sec_title,
                "icon": icon,
                "project": proj["id"],
                "projectName": proj["name"],
                "projectSub": proj["subtitle"],
                "section": sec_key,
                "docs": slugs,
                "subgroups": [
                    {"title": t, "docs": [s for s in items if s in docs]}
                    for t, items in subs
                ],
            })

    return {
        "generatedAt": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "brand": BRAND,
        "sections": [{"key": k, "title": t, "icon": i} for k, t, i in SECTIONS],
        "projects": [
            {"id": p["id"], "name": p["name"], "subtitle": p["subtitle"],
             "dir": proj_dirs(p)[0], "dirs": proj_dirs(p)}
            for p in PROJECTS
        ],
        "groups": groups,
        "docs": docs,
        "stats": {
            "docCount": len(docs),
            "chars": total_chars,
            "mermaid": total_mermaid,
            "codeBlocks": total_code,
        },
    }


# ---------------------------------------------------------------- 存储层
class Store:
    """SQLite 状态：阅读进度与评论。只存本机，不进入 Markdown。"""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._local = threading.local()
        self.path = str(path)
        with self._conn() as c:
            c.executescript(
                """
                CREATE TABLE IF NOT EXISTS progress (
                  slug TEXT PRIMARY KEY,
                  top INTEGER NOT NULL DEFAULT 0,
                  progress REAL NOT NULL DEFAULT 0,
                  done INTEGER NOT NULL DEFAULT 0,
                  updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS comments (
                  id TEXT PRIMARY KEY,
                  slug TEXT NOT NULL,
                  quote TEXT NOT NULL DEFAULT '',
                  body TEXT NOT NULL,
                  anchor TEXT,
                  resolved INTEGER NOT NULL DEFAULT 0,
                  created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_comments_slug ON comments(slug);
                CREATE TABLE IF NOT EXISTS notes (
                  slug TEXT PRIMARY KEY,
                  body TEXT NOT NULL DEFAULT '',
                  updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS doc_draft (
                  slug TEXT PRIMARY KEY,
                  body TEXT NOT NULL,
                  doc TEXT,
                  updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS images (
                  id TEXT PRIMARY KEY,
                  mime TEXT NOT NULL,
                  data TEXT NOT NULL,
                  created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS doc_publish (
                  slug TEXT PRIMARY KEY,
                  body TEXT NOT NULL,
                  doc TEXT,
                  updated_at INTEGER NOT NULL
                );
                """
            )
            # 旧库升级：补 doc 列
            for ddl in (
                "ALTER TABLE doc_publish ADD COLUMN doc TEXT",
                "ALTER TABLE comments ADD COLUMN anchor TEXT",
            ):
                try:
                    c.execute(ddl)
                except sqlite3.OperationalError:
                    pass
    def _conn(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self.path, timeout=10)
            conn.row_factory = sqlite3.Row
            self._local.conn = conn
        return conn

    # progress
    def all_progress(self) -> dict[str, dict]:
        rows = self._conn().execute("SELECT * FROM progress").fetchall()
        return {
            r["slug"]: {
                "top": r["top"],
                "progress": r["progress"],
                "done": bool(r["done"]),
                "ts": r["updated_at"],
            }
            for r in rows
        }

    def set_progress(self, slug: str, top: int, progress: float, done: bool) -> None:
        self._conn().execute(
            "INSERT INTO progress(slug, top, progress, done, updated_at) VALUES(?,?,?,?,?) "
            "ON CONFLICT(slug) DO UPDATE SET top=excluded.top, progress=excluded.progress, "
            "done=excluded.done, updated_at=excluded.updated_at",
            (slug, int(top), float(progress), 1 if done else 0, int(time.time() * 1000)),
        )
        self._conn().commit()

    # notes
    def note(self, slug: str) -> dict:
        r = self._conn().execute("SELECT * FROM notes WHERE slug=?", (slug,)).fetchone()
        if not r:
            return {"body": "", "updatedAt": 0}
        return {"body": r["body"] or "", "updatedAt": int(r["updated_at"] or 0)}

    def set_note(self, slug: str, body: str) -> int:
        now = int(time.time() * 1000)
        with self._conn() as c:
            c.execute(
                "INSERT INTO notes(slug, body, updated_at) VALUES(?,?,?) "
                "ON CONFLICT(slug) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at",
                (slug, body, now),
            )
        return now

    # comments
    def comments(self, slug: str | None = None) -> list[dict]:
        import json as _json
        if slug:
            rows = self._conn().execute(
                "SELECT * FROM comments WHERE slug=? ORDER BY created_at ASC", (slug,)
            ).fetchall()
        else:
            rows = self._conn().execute(
                "SELECT * FROM comments ORDER BY created_at ASC"
            ).fetchall()
        out = []
        for r in rows:
            item = {
                "id": r["id"],
                "slug": r["slug"],
                "quote": r["quote"],
                "body": r["body"],
                "anchor": None,
                "resolved": bool(r["resolved"]),
                "ts": r["created_at"],
            }
            try:
                if r["anchor"]:
                    item["anchor"] = _json.loads(r["anchor"])
            except Exception:
                item["anchor"] = None
            out.append(item)
        return out

    def get_draft(self, slug: str) -> dict | None:
        import json as _json
        row = self._conn().execute(
            "SELECT slug, body, doc, updated_at FROM doc_draft WHERE slug=?", (slug,)
        ).fetchone()
        if not row:
            return None
        out = dict(row)
        if out.get("doc"):
            try:
                out["doc"] = _json.loads(out["doc"])
            except Exception:
                out["doc"] = None
        return out

    def save_draft(self, slug: str, body: str, doc: dict | None) -> None:
        import json as _json
        doc_json = _json.dumps(doc, ensure_ascii=False) if doc else None
        self._conn().execute(
            "INSERT INTO doc_draft(slug, body, doc, updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(slug) DO UPDATE SET body=excluded.body, doc=excluded.doc, updated_at=excluded.updated_at",
            (slug, body[:500000], doc_json, int(time.time() * 1000)),
        )
        self._conn().commit()

    def delete_draft(self, slug: str) -> None:
        self._conn().execute("DELETE FROM doc_draft WHERE slug=?", (slug,))
        self._conn().commit()

    def save_image(self, mime: str, data: str) -> str:
        cid = "i" + format(int(time.time() * 1000), "x") + os.urandom(3).hex()
        self._conn().execute(
            "INSERT INTO images(id, mime, data, created_at) VALUES(?,?,?,?)",
            (cid, mime, data, int(time.time() * 1000)),
        )
        self._conn().commit()
        return cid

    def get_image(self, cid: str) -> dict | None:
        row = self._conn().execute("SELECT id, mime, data FROM images WHERE id=?", (cid,)).fetchone()
        return dict(row) if row else None

    def get_published(self, slug: str) -> dict | None:
        row = self._conn().execute(
            "SELECT slug, body, doc, updated_at FROM doc_publish WHERE slug=?", (slug,)
        ).fetchone()
        if not row:
            return None
        out = dict(row)
        if out.get("doc"):
            import json as _json
            try:
                out["doc"] = _json.loads(out["doc"])
            except Exception:
                out["doc"] = None
        return out

    def publish_doc(self, slug: str, body: str, doc: dict | None = None) -> None:
        import json as _json
        doc_json = _json.dumps(doc, ensure_ascii=False) if doc else None
        self._conn().execute(
            "INSERT INTO doc_publish(slug, body, doc, updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(slug) DO UPDATE SET body=excluded.body, doc=excluded.doc, updated_at=excluded.updated_at",
            (slug, body[:500000], doc_json, int(time.time() * 1000)),
        )
        self._conn().commit()

    def unpublish_doc(self, slug: str) -> None:
        self._conn().execute("DELETE FROM doc_publish WHERE slug=?", (slug,))
        self._conn().commit()

    @staticmethod
    def _clean_body(body: str) -> str:
        import re as _re
        out = str(body or "")
        for tag in ("script", "style", "iframe", "object", "embed"):
            out = _re.sub(r"<\s*" + tag + r"[^>]*>.*?<\s*/\s*" + tag + r"\s*>", "", out, flags=_re.S | _re.I)
            out = _re.sub(r"<\s*/?\s*" + tag + r"[^>]*>", "", out, flags=_re.I)
        out = _re.sub(r"\son\w+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", out, flags=_re.I)
        return out.replace("javascript:", "").strip()[:8000]

    def add_comment(self, slug: str, quote: str, body: str, anchor: dict | None = None) -> dict:
        body = self._clean_body(body)
        cid = "c" + format(int(time.time() * 1000), "x") + os.urandom(3).hex()
        ts = int(time.time() * 1000)
        import json as _json
        anchor_json = _json.dumps(anchor, ensure_ascii=False) if anchor else None
        self._conn().execute(
            "INSERT INTO comments(id, slug, quote, body, anchor, resolved, created_at) VALUES(?,?,?,?,?,0,?)",
            (cid, slug, quote, body, anchor_json, ts),
        )
        self._conn().commit()
        return {"id": cid, "slug": slug, "quote": quote, "body": body, "anchor": anchor, "resolved": False, "ts": ts}

    def update_comment(self, slug: str, cid: str, patch: dict) -> bool:
        sets, args = [], []
        if "resolved" in patch:
            sets.append("resolved=?")
            args.append(1 if patch["resolved"] else 0)
        if isinstance(patch.get("body"), str):
            sets.append("body=?")
            args.append(self._clean_body(patch["body"]))
        if not sets:
            return False
        args.extend([slug, cid])
        cur = self._conn().execute(
            "UPDATE comments SET " + ", ".join(sets) + " WHERE slug=? AND id=?", tuple(args)
        )
        self._conn().commit()
        return cur.rowcount > 0

    def delete_comment(self, slug: str, cid: str) -> bool:
        cur = self._conn().execute("DELETE FROM comments WHERE slug=? AND id=?", (slug, cid))
        self._conn().commit()
        return cur.rowcount > 0


# ---------------------------------------------------------------- 检索
def snippet(plain: str, q: str, width: int = 100) -> str:
    low = plain.lower()
    idx = low.find(q.lower())
    if idx < 0:
        return plain[:width] + ("…" if len(plain) > width else "")
    start = max(0, idx - width // 2)
    end = min(len(plain), idx + len(q) + width // 2)
    return ("…" if start else "") + plain[start:end] + ("…" if end < len(plain) else "")


def search_docs(content: dict, q: str, limit: int = 20) -> list[dict]:
    q = (q or "").strip()
    if not q:
        return []
    terms = [t for t in re.split(r"\s+", q) if t]
    out = []
    for slug, doc in content["docs"].items():
        hay = doc["plain"].lower()
        title = doc["title"].lower()
        heads = " ".join(h["text"] for h in doc["headings"]).lower()
        score = 0
        for t in terms:
            tl = t.lower()
            score += title.count(tl) * 8
            score += heads.count(tl) * 3
            score += hay.count(tl)
        if score <= 0:
            continue
        out.append({
            "slug": slug,
            "title": doc["title"],
            "project": doc["project"],
            "projectName": doc["projectName"],
            "section": doc["section"],
            "subgroup": doc["subgroup"],
            "snippet": snippet(doc["plain"], q),
            "score": score,
        })
    out.sort(key=lambda r: (-r["score"], r["title"]))
    return out[: max(1, min(limit, 50))]


def ask(content: dict, q: str) -> dict:
    """检索式问答：不接大模型，只返回命中的文档与原文片段。"""
    hits = search_docs(content, q, 5)
    if not hits:
        return {
            "question": q,
            "answer": "没有找到与「%s」相关的段落，换个关键词试试。" % q,
            "refs": [],
            "mode": "retrieval",
        }
    answer = "在 %d 篇文档中找到与「%s」相关的内容，下面按相关度排序。" % (len(hits), q)
    return {
        "question": q,
        "answer": answer,
        "refs": [
            {"slug": h["slug"], "title": h["title"], "snippet": h["snippet"], "score": h["score"]}
            for h in hits
        ],
        "mode": "retrieval",
    }


# ---------------------------------------------------------------- 判题
JUDGE_ENABLED = os.environ.get("KB_JUDGE", "1") != "0"
JUDGE_LANGS = judge_runner.available_languages() if JUDGE_ENABLED else []
_judge_sem = threading.BoundedSemaphore(2)
_judge_hits: dict[str, list[float]] = {}
_judge_lock = threading.Lock()


def _rate_ok(ip: str, limit: int = 30, window: float = 60.0) -> bool:
    now = time.time()
    with _judge_lock:
        hits = [t for t in _judge_hits.get(ip, []) if now - t < window]
        if len(hits) >= limit:
            _judge_hits[ip] = hits
            return False
        hits.append(now)
        _judge_hits[ip] = hits
        return True


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "KBWiki/1.0"
    content: dict = {}
    store: Store = None  # type: ignore

    # ---- 静态 ----
    def _serve_static(self, path: str) -> None:
        rel = urllib.parse.unquote(path.split("?", 1)[0])
        if rel in ("", "/"):
            rel = "/index.html"
        target = (SITE_DIR / rel.lstrip("/")).resolve()
        try:
            target.relative_to(SITE_DIR.resolve())
        except ValueError:
            return self._send(403, b"forbidden", "text/plain")
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            not_found = SITE_DIR / "404.html"
            if not_found.is_file():
                return self._send(404, not_found.read_bytes(), "text/html; charset=utf-8")
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        body = target.read_bytes()
        # HTML/JS/CSS 不缓存，避免开发时看到旧页面
        self._send(200, body, ctype, cache=(target.suffix not in (".html", ".js", ".css")))

    # ---- 工具 ----
    def _send(self, status: int, body: bytes, ctype: str, cache: bool = False) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=3600" if cache else "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, data, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8")

    def _body(self) -> dict:
        try:
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n else b"{}"
            data = json.loads(raw.decode("utf-8") or "{}")
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def log_message(self, fmt, *args):  # 精简日志
        if "/api/" in (args[0] if args else ""):
            return
        sys.stderr.write("[wiki] %s\n" % (fmt % args))

    # ---- 路由 ----
    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if not path.startswith("/api/"):
            return self._serve_static(path)
        qs = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        parts = [urllib.parse.unquote(p) for p in path.strip("/").split("/")]
        c = self.content
        try:
            if parts == ["api", "health"]:
                return self._json({"ok": True, "docs": len(c["docs"])})
            if parts == ["api", "judge", "health"]:
                return self._json({"ok": True, "languages": JUDGE_LANGS})
            if parts == ["api", "site"]:
                docs_meta = {
                    slug: {
                        "slug": slug,
                        "title": d["title"],
                        "project": d["project"],
                        "projectName": d["projectName"],
                        "section": d["section"],
                        "subgroup": d["subgroup"],
                        "chars": d["chars"],
                        "mermaid": d["mermaid"],
                        "codeBlocks": d["codeBlocks"],
                        "readMinutes": d["readMinutes"],
                        "format": d.get("format", "md"),
                    }
                    for slug, d in c["docs"].items()
                }
                return self._json({
                    "generatedAt": c["generatedAt"],
                    "brand": c["brand"],
                    "stats": c["stats"],
                    "sections": c["sections"],
                    "projects": c["projects"],
                    "groups": c["groups"],
                    "docs": docs_meta,
                })
            if parts == ["api", "nav"]:
                return self._json({"projects": c["projects"], "groups": c["groups"]})
            if len(parts) == 3 and parts[1] == "doc":
                doc = c["docs"].get(parts[2])
                if not doc:
                    return self._json({"error": "not found", "slug": parts[2]}, 404)
                out = {k: v for k, v in doc.items() if k != "plain"}
                pub = self.store.get_published(parts[2])
                if pub:
                    out["body"] = pub["body"]
                    out["publishedAt"] = pub["updated_at"]
                    if pub.get("doc"):
                        out["doc"] = pub["doc"]
                return self._json(out)
            if len(parts) == 3 and parts[1] == "private" and parts[2] == "list":
                return self._json({"error": "private data is only available online"}, 404)
            if len(parts) == 4 and parts[1] == "private" and parts[2] == "doc":
                return self._json({"error": "private data is only available online"}, 404)
            if len(parts) == 3 and parts[1] == "draft":
                draft = self.store.get_draft(parts[2])
                return self._json(draft or {"empty": True})
            if len(parts) == 3 and parts[1] == "image":
                row = self.store.get_image(parts[2])
                if not row:
                    return self._json({"error": "not found"}, 404)
                import base64 as _b64
                payload = _b64.b64decode(row["data"])
                self.send_response(200)
                self.send_header("Content-Type", row["mime"])
                self.send_header("Cache-Control", "public, max-age=31536000, immutable")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            if parts == ["api", "home"]:
                prog = self.store.all_progress()
                recent = []
                for slug, p in sorted(prog.items(), key=lambda x: -x[1]["ts"]):
                    if slug in c["docs"]:
                        d = c["docs"][slug]
                        recent.append({
                            "slug": slug,
                            "title": d["title"],
                            "projectName": d["projectName"],
                            "progress": p["progress"],
                            "done": p["done"],
                            "ts": p["ts"],
                        })
                order = [s for g in c["groups"] for s in g["docs"]]
                nxt = next((s for s in order if not prog.get(s, {}).get("done")), None)
                return self._json({
                    "stats": c["stats"],
                    "recent": recent[:8],
                    "nextUnread": nxt,
                    "nextUnreadTitle": c["docs"][nxt]["title"] if nxt else None,
                })
            if parts == ["api", "search"]:
                q = (qs.get("q") or [""])[0]
                limit = int((qs.get("limit") or ["20"])[0] or 20)
                return self._json({"q": q, "results": search_docs(c, q, limit)})
            if parts == ["api", "ask"]:
                q = (qs.get("q") or [""])[0]
                return self._json(ask(c, q))
            if parts == ["api", "progress"]:
                return self._json(self.store.all_progress())
            if len(parts) == 3 and parts[1] in ("progress",):
                slug = parts[2]
                if slug not in c["docs"]:
                    return self._json({"error": "not found"}, 404)
                return self._json(self.store.all_progress().get(slug, {"top": 0, "progress": 0, "done": False}))
            if parts == ["api", "comments"]:
                return self._json(self.store.comments())
            if len(parts) == 3 and parts[1] == "notes":
                return self._json(self.store.note(parts[2]))
            if len(parts) == 3 and parts[1] == "comments":
                return self._json(self.store.comments(parts[2]))
            if len(parts) == 4 and parts[1] == "export" and parts[2] == "comments":
                return self._json(self.export_comments(parts[3]))
            return self._json({"error": "not found"}, 404)
        except Exception as e:  # 不把堆栈抛给前端
            return self._json({"error": str(e)}, 500)

    def do_HEAD(self):
        self.do_GET()

    def do_PUT(self):
        path = urllib.parse.urlsplit(self.path).path
        parts = [urllib.parse.unquote(p) for p in path.strip("/").split("/")]
        if len(parts) == 3 and parts[1] == "notes":
            data = self._body() or {}
            body = str(data.get("body") or "")
            if len(body) > 50000:
                return self._json({"error": "note too large"}, 413)
            return self._json({"ok": True, "updatedAt": self.store.set_note(parts[2], body)})
        if len(parts) == 3 and parts[1] == "progress":
            slug = parts[2]
            if slug not in self.content["docs"]:
                return self._json({"error": "not found"}, 404)
            data = self._body()
            top = max(0, int(data.get("top") or 0))
            progress = max(0.0, min(1.0, float(data.get("progress") or 0)))
            done = bool(data.get("done"))
            self.store.set_progress(slug, top, progress, done)
            return self._json({"ok": True})
        return self._json({"error": "not found"}, 404)

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        parts = [urllib.parse.unquote(p) for p in path.strip("/").split("/")]
        if len(parts) == 3 and parts[1] == "private" and parts[2] == "import":
            return self._json({"error": "private import is only available online"}, 404)
        if len(parts) == 3 and parts[1] == "draft":
            data = self._body() or {}
            self.store.save_draft(parts[2], str(data.get("body") or ""), data.get("doc") if isinstance(data.get("doc"), dict) else None)
            return self._json({"ok": True})
        if parts[1:] == ["upload"]:
            data = self._body() or {}
            mime = str(data.get("mime") or "")
            raw = str(data.get("data") or "")
            if not mime.startswith("image/"):
                return self._json({"error": "not an image"}, 400)
            if not raw or len(raw) > 4000000:
                return self._json({"error": "image too large"}, 413)
            cid = self.store.save_image(mime, raw)
            return self._json({"url": "/api/image/" + cid, "id": cid})
        if len(parts) == 3 and parts[1] == "publish":
            slug = parts[2]
            if slug not in self.content["docs"]:
                return self._json({"error": "not found"}, 404)
            data = self._body() or {}
            body = str(data.get("body") or "")
            if not body.strip():
                return self._json({"error": "empty body"}, 400)
            doc = data.get("doc") if isinstance(data.get("doc"), dict) else None
            self.store.publish_doc(slug, body, doc)
            return self._json({"ok": True})
        if parts == ["api", "judge"]:
            if not JUDGE_ENABLED:
                return self._json({"ok": False, "error": "disabled", "message": "判题已关闭"}, 503)
            ip = self.client_address[0] if self.client_address else "?"
            if not _rate_ok(ip):
                return self._json({"ok": False, "error": "rate_limit", "message": "判题太频繁，请稍后再试"}, 429)
            data = self._body()
            try:
                if not _judge_sem.acquire(timeout=5):
                    return self._json({"ok": False, "error": "busy", "message": "判题队列已满，请稍后再试"}, 503)
                try:
                    result = judge_runner.run_submission(
                        str(data.get("language") or ""),
                        str(data.get("code") or ""),
                        data.get("tests") or [],
                        str(data.get("entry") or ""),
                        int(data.get("timeLimitMs") or 1000),
                    )
                finally:
                    _judge_sem.release()
                return self._json(result)
            except judge_runner.JudgeError as e:
                return self._json({"ok": False, "error": "judge", "message": str(e)}, 400)
            except Exception as e:
                return self._json({"ok": False, "error": "internal", "message": str(e)}, 500)
        if len(parts) == 3 and parts[1] == "comments":
            slug = parts[2]
            if slug not in self.content["docs"]:
                return self._json({"error": "not found"}, 404)
            data = self._body()
            body = str(data.get("body") or "").strip()
            if not body:
                return self._json({"error": "empty body"}, 400)
            anchor = data.get("anchor") if isinstance(data.get("anchor"), dict) else None
            comment = self.store.add_comment(slug, str(data.get("quote") or "")[:280], body[:2000], anchor)
            return self._json(comment, 201)
        return self._json({"error": "not found"}, 404)

    def do_PATCH(self):
        path = urllib.parse.urlsplit(self.path).path
        parts = [urllib.parse.unquote(p) for p in path.strip("/").split("/")]
        if len(parts) == 4 and parts[1] == "comments":
            ok = self.store.update_comment(parts[2], parts[3], self._body() or {})
            return self._json({"ok": ok}, 200 if ok else 404)
        return self._json({"error": "not found"}, 404)

    def do_DELETE(self):
        path = urllib.parse.urlsplit(self.path).path
        parts = [urllib.parse.unquote(p) for p in path.strip("/").split("/")]
        if len(parts) == 3 and parts[1] == "draft":
            self.store.delete_draft(parts[2])
            return self._json({"ok": True})
        if len(parts) == 3 and parts[1] == "publish":
            self.store.unpublish_doc(parts[2])
            return self._json({"ok": True})
        if len(parts) == 4 and parts[1] == "comments":
            ok = self.store.delete_comment(parts[2], parts[3])
            return self._json({"ok": ok}, 200 if ok else 404)
        return self._json({"error": "not found"}, 404)

    def export_comments(self, slug: str) -> dict:
        doc = self.content["docs"].get(slug)
        items = self.store.comments(slug)
        return {
            "slug": slug,
            "title": doc["title"] if doc else slug,
            "source": doc["source"] if doc else "",
            "comments": items,
        }


# ---------------------------------------------------------------- 启动
def main() -> None:
    ap = argparse.ArgumentParser(description="求职知识库后端服务")
    # 预览/托管环境会用 PORT 指定端口；未指定时默认 8766
    ap.add_argument("--host", default=os.environ.get("KB_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT") or 8766))
    ap.add_argument("--check", action="store_true", help="只构建内容并打印统计")
    args = ap.parse_args()

    content = build_content()
    if args.check:
        print(json.dumps({
            "docs": len(content["docs"]),
            "groups": len(content["groups"]),
            "chars": content["stats"]["chars"],
        }, ensure_ascii=False))
        return

    Handler.content = content
    Handler.store = Store(DB_PATH)

    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    srv.allow_reuse_address = True
    print("知识库服务已启动：http://%s:%d/" % (args.host, args.port))
    print("  API   http://%s:%d/api/site" % (args.host, args.port))
    print("  文档  %d 篇 / 分组 %d 个" % (len(content["docs"]), len(content["groups"])))
    if JUDGE_LANGS:
        print("  判题  /api/judge（%s）—— 本地执行用户代码，请勿把服务暴露到公网" % "、".join(JUDGE_LANGS))
    else:
        print("  判题  未启用（KB_JUDGE=0 或缺少 node/python）")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")


if __name__ == "__main__":
    main()
