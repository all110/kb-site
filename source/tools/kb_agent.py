#!/usr/bin/env python3
"""知识库内置 Agent（pi 风格的最小 harness）。

设计参照 pi.dev 的架构，但用零依赖的 Python 实现，和 kb_server 一起工作：

  · Agent loop      —— 组装上下文 → 调模型 → 执行工具 → 回灌结果 → 再调，直到没有工具调用
  · Tools           —— 注册表式工具，读写类工具带「权限门禁」
  · Session         —— JSONL 持久化，每条消息有 id / parent，天然可分支
  · Compaction      —— 超出预算时先截断旧工具结果，再丢最老的轮次
  · Steering/Abort  —— 运行中可中止；排队消息下一轮进入
  · Context         —— 系统提示词 + 活动分支历史 + 工具定义 + 选区上下文

模型调用走 OpenAI 兼容接口，支持流式（delta 里区分正文与思考内容），
也兼容不返回 reasoning_content 的普通模型。

只用 Python 3 标准库。
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
import urllib.error
import urllib.request
from pathlib import Path

KB_DIR = Path(__file__).resolve().parent.parent        # docs/yondata-kb
WORKSPACE = KB_DIR.parent.parent                       # 仓库根
# 知识库源目录：每个子目录是一个项目的文档（与 kb_groups.py 的 PROJECTS 对齐）
DOC_ROOTS = {
    "yondata": KB_DIR.parent / "yondata",
    "data-engine": KB_DIR.parent / "data-engine",
    "onlinecode": KB_DIR.parent / "onlinecode",
}
DOCS_DIR = DOC_ROOTS["yondata"]
REPOS_DIR = WORKSPACE / "repos"
AGENT_DIR = KB_DIR / ".runtime" / "agent"
SESSIONS_DIR = AGENT_DIR / "sessions"
DRAFTS_DIR = AGENT_DIR / "drafts"
CFG_FILE = KB_DIR / ".runtime" / "ai-models.json"

MAX_STEPS = 16
MAX_TOOL_RESULT = 12000          # 单个工具结果回灌给模型的上限（字符）
MAX_HISTORY_CHARS = 140000       # 触发压缩的会话体量
KEEP_RECENT = 10                 # 压缩时完整保留的最近条目数
CALL_TIMEOUT = 240
APPROVAL_TIMEOUT = 300

# ---------------------------------------------------------------- 模型配置

_cfg_lock = threading.Lock()


def load_cfg() -> dict:
    try:
        data = json.loads(CFG_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"models": [], "activeId": None}
    return {"models": data.get("models") or [], "activeId": data.get("activeId")}


def pick_model(model_id: str | None) -> dict | None:
    cfg = load_cfg()
    models = [m for m in cfg["models"] if isinstance(m, dict)]
    if model_id:
        for m in models:
            if m.get("id") == model_id:
                return m
    for m in models:
        if m.get("id") == cfg.get("activeId"):
            return m
    return models[0] if models else None


def resolve_key(model: dict) -> str:
    key = (model.get("apiKey") or "").strip()
    if key.startswith("env:"):
        return os.environ.get(key[4:], "").strip()
    return key


# ---------------------------------------------------------------- 工具

class ToolError(Exception):
    pass


def _deny(path: Path) -> bool:
    parts = {p.lower() for p in path.parts}
    blocked = {".git", "node_modules", "target", "dist", "build", ".vscode",
               ".runtime", "__pycache__", "资料", "现有文档", ".idea"}
    if parts & {p.lower() for p in blocked}:
        return True
    return False


def _clip(text: str, limit: int = MAX_TOOL_RESULT) -> str:
    text = text if isinstance(text, str) else json.dumps(text, ensure_ascii=False)
    if len(text) <= limit:
        return text
    return text[:limit] + "\n…（已截断，原长 %d 字符）" % len(text)


def _with_lines(text: str, start: int = 1) -> str:
    lines = text.splitlines()
    width = len(str(start + len(lines)))
    return "\n".join("%*d\t%s" % (width, start + i, ln) for i, ln in enumerate(lines))


def doc_index() -> list[dict]:
    out = []
    for project, root in DOC_ROOTS.items():
        if not root.is_dir():
            continue
        for p in sorted(root.glob("*.md")):
            try:
                chars = len(p.read_text(encoding="utf-8", errors="replace"))
            except OSError:
                continue
            out.append({"slug": p.stem, "chars": chars, "project": project,
                        "path": p, "rel": "docs/%s/%s.md" % (project, p.name)})
    return out


def _doc_path(slug: str, project: str | None = None) -> Path:
    """按 slug 定位源文件；slug 可以写成「项目名/文档名」的形式。"""
    slug = slug.strip()
    if slug.lower().endswith(".md"):
        slug = slug[:-3]
    if "/" in slug or "\\" in slug:
        head, _, tail = slug.replace("\\", "/").partition("/")
        if project is None and head in DOC_ROOTS:
            project, slug = head, tail
        else:
            raise ToolError("slug 不合法：%s" % slug)
    if slug in (".", "..") or "/" in slug or "\\" in slug:
        raise ToolError("slug 不合法：%s" % slug)
    if project is not None:
        root = DOC_ROOTS.get(project)
        if not root or not root.is_dir():
            raise ToolError("没有这个项目：%s" % project)
        p = root / (slug + ".md")
        if not p.is_file():
            raise ToolError("没有这篇文档：%s" % slug)
        return p
    for root in DOC_ROOTS.values():
        p = root / (slug + ".md")
        if p.is_file():
            return p
    raise ToolError("没有这篇文档：%s" % slug)


def tool_kb_list_docs(args: dict) -> str:
    docs = doc_index()
    lines = ["共 %d 篇文档：" % len(docs)]
    by_proj: dict[str, list[dict]] = {}
    for d in docs:
        by_proj.setdefault(d["project"], []).append(d)
    for proj, items in by_proj.items():
        lines.append("")
        lines.append("[%s] %d 篇" % (proj, len(items)))
        for d in items:
            lines.append("- %s（%d 字符）" % (d["slug"], d["chars"]))
    return "\n".join(lines)


def tool_kb_search(args: dict) -> str:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ToolError("query 不能为空")
    limit = max(1, min(int(args.get("limit") or 8), 30))
    try:
        pat = re.compile(re.escape(query), re.I)
    except re.error:
        raise ToolError("查询里有非法字符")
    hits = []
    for d in doc_index():
        p = d["path"]
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        count = 0
        for i, line in enumerate(text.splitlines(), 1):
            if pat.search(line):
                count += 1
                if len(hits) < limit:
                    snippet = line.strip()
                    if len(snippet) > 180:
                        m = pat.search(snippet)
                        s = max(0, m.start() - 60)
                        snippet = ("…" if s else "") + snippet[s:s + 180] + "…"
                    hits.append("%s/%s:%d  %s" % (d["project"], d["slug"], i, snippet))
                else:
                    break
        if len(hits) >= limit:
            break
    if not hits:
        return "没有命中「%s」。可以换关键词，或用 kb_list_docs 看看有哪些文档。" % query
    return "命中（最多 %d 条）：\n" % limit + "\n".join(hits)


def tool_kb_outline(args: dict) -> str:
    p = _doc_path(str(args.get("slug") or ""))
    text = p.read_text(encoding="utf-8", errors="replace")
    heads = []
    for i, line in enumerate(text.splitlines(), 1):
        m = re.match(r"^(#{1,4})\s+(.+)$", line)
        if m:
            heads.append("%s %s（第 %d 行）" % ("  " * (len(m.group(1)) - 1) + "•", m.group(2).strip(), i))
    return "\n".join(heads) or "（这篇文档没有标题层级）"


def tool_kb_read(args: dict) -> str:
    p = _doc_path(str(args.get("slug") or ""))
    start = max(1, int(args.get("start_line") or 1))
    max_lines = max(1, min(int(args.get("max_lines") or 200), 800))
    lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
    chunk = lines[start - 1:start - 1 + max_lines]
    if not chunk:
        raise ToolError("起始行超出文档长度（共 %d 行）" % len(lines))
    tail = "" if start - 1 + max_lines >= len(lines) else \
        "\n…（还有 %d 行，用 start_line=%d 继续）" % (len(lines) - (start - 1 + max_lines), start + max_lines)
    return _with_lines("\n".join(chunk), start) + tail


def tool_repo_search(args: dict) -> str:
    pattern = str(args.get("pattern") or "").strip()
    if not pattern:
        raise ToolError("pattern 不能为空")
    glob = str(args.get("glob") or "").strip().lower()
    limit = max(1, min(int(args.get("limit") or 20), 60))
    if not REPOS_DIR.is_dir():
        raise ToolError("工作区没有 repos/ 目录，无法检索源码")

    exts = {".java", ".xml", ".json", ".sql", ".md", ".js", ".ts", ".tsx",
            ".py", ".yaml", ".yml", ".properties", ".vue", ".css", ".html"}
    try:
        pat = re.compile(pattern)
    except re.error as e:
        raise ToolError("正则不合法：%s" % e)

    hits, scanned = [], 0
    for root, dirs, files in os.walk(REPOS_DIR):
        rp = Path(root)
        dirs[:] = [d for d in dirs if not _deny(rp / d)]
        for fn in files:
            fp = rp / fn
            if _deny(fp) or fp.suffix.lower() not in exts:
                continue
            if glob and glob not in fn.lower():
                continue
            try:
                if fp.stat().st_size > 512 * 1024:
                    continue
                text = fp.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            scanned += 1
            for i, line in enumerate(text.splitlines(), 1):
                if pat.search(line):
                    hits.append("%s:%d  %s" % (fp.relative_to(WORKSPACE).as_posix(), i, line.strip()[:200]))
                    if len(hits) >= limit:
                        break
            if len(hits) >= limit:
                break
        if len(hits) >= limit:
            break
    if not hits:
        return "扫描了 %d 个文件，没有命中 `%s`。" % (scanned, pattern)
    return "扫描 %d 个文件，命中：\n" % scanned + "\n".join(hits)


def tool_repo_read(args: dict) -> str:
    rel = str(args.get("path") or "").strip().replace("\\", "/")
    if not rel or rel.startswith("/") or ".." in rel.split("/"):
        raise ToolError("路径不合法")
    p = (REPOS_DIR / rel).resolve()
    try:
        p.relative_to(REPOS_DIR.resolve())
    except ValueError:
        raise ToolError("路径越界")
    if not p.is_file() or _deny(p):
        raise ToolError("文件不存在或不可读")
    if p.stat().st_size > 2 * 1024 * 1024:
        raise ToolError("文件太大（>2MB），请用 repo_search 定位")
    start = max(1, int(args.get("start_line") or 1))
    max_lines = max(1, min(int(args.get("max_lines") or 200), 800))
    lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
    chunk = lines[start - 1:start - 1 + max_lines]
    if not chunk:
        raise ToolError("起始行超出文件长度（共 %d 行）" % len(lines))
    return _clip(_with_lines("\n".join(chunk), start))


def tool_draft_write(args: dict) -> str:
    name = re.sub(r"[^\w一-龥.-]+", "_", str(args.get("name") or "note")).strip("._") or "note"
    if not name.endswith(".md"):
        name += ".md"
    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    p = DRAFTS_DIR / name
    p.write_text(str(args.get("content") or ""), encoding="utf-8")
    return "已写入草稿：%s（%d 字符）。草稿不会改动正式文档。" % (
        p.relative_to(WORKSPACE).as_posix(), len(str(args.get("content") or "")))


def tool_doc_edit(args: dict) -> str:
    p = _doc_path(str(args.get("slug") or ""))
    old = str(args.get("old_text") or "")
    new = str(args.get("new_text") or "")
    if not old:
        raise ToolError("old_text 不能为空")
    text = p.read_text(encoding="utf-8")
    n = text.count(old)
    if n == 0:
        raise ToolError("原文里找不到这段文字，没有改动")
    if n > 1:
        raise ToolError("这段文字在文档里出现了 %d 次，请提供更长的上下文以保证唯一性" % n)
    p.write_text(text.replace(old, new, 1), encoding="utf-8")
    return "已修改 %s；这是源文件改动，站点内容需要重新构建才生效（kb_build）。" % p.name


def tool_kb_build(args: dict) -> str:
    script = KB_DIR / "tools" / "build_kb.py"
    try:
        proc = subprocess.run([sys.executable, str(script)], cwd=str(WORKSPACE),
                              capture_output=True, text=True, timeout=120,
                              encoding="utf-8", errors="replace")
    except subprocess.TimeoutExpired:
        raise ToolError("构建超时（120s）")
    out = (proc.stdout or "") + (proc.stderr or "")
    return "构建退出码 %d：\n%s" % (proc.returncode, _clip(out, 4000))


TOOLS = [
    {
        "name": "kb_list_docs",
        "description": "列出知识库全部文档（slug 与字数）。不确定有哪些文档时先调用它。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "kb_search",
        "description": "在知识库正文里做关键词检索，返回命中的文档、行号和上下文片段。",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "关键词，按字面匹配，不区分大小写"},
                "limit": {"type": "integer", "description": "最多返回条数，默认 8"},
            },
            "required": ["query"],
        },
    },
    {
        "name": "kb_outline",
        "description": "查看某篇文档的标题结构（章节列表与行号），用来决定读哪一段。",
        "parameters": {
            "type": "object",
            "properties": {"slug": {"type": "string", "description": "文档 slug，如「简历-YonData开发」"}},
            "required": ["slug"],
        },
    },
    {
        "name": "kb_read",
        "description": "按行读取某篇文档。返回内容带行号，便于引用。",
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "start_line": {"type": "integer", "description": "起始行，默认 1"},
                "max_lines": {"type": "integer", "description": "最多读多少行，默认 200，上限 800"},
            },
            "required": ["slug"],
        },
    },
    {
        "name": "repo_search",
        "description": "在 repos/ 下的源码里做正则检索（Java/XML/SQL/JS 等文本文件），返回文件路径、行号和代码行。用于回答实现细节类问题。",
        "parameters": {
            "type": "object",
            "properties": {
                "pattern": {"type": "string", "description": "Python 正则"},
                "glob": {"type": "string", "description": "可选，文件名子串过滤，如 .java"},
                "limit": {"type": "integer", "description": "最多条数，默认 20"},
            },
            "required": ["pattern"],
        },
    },
    {
        "name": "repo_read",
        "description": "读取 repos/ 下的源码文件片段（相对仓库根的路径）。",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "如 repos/yondata/... 或 repo 名开始的相对路径"},
                "start_line": {"type": "integer"},
                "max_lines": {"type": "integer"},
            },
            "required": ["path"],
        },
    },
    {
        "name": "draft_write",
        "description": "把整理好的内容写成草稿，存到 .runtime/agent/drafts/。用于产出可复制的成稿，不会改正式文档。",
        "parameters": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "文件名，如「面试-能力亮点」"},
                "content": {"type": "string", "description": "Markdown 全文"},
            },
            "required": ["name", "content"],
        },
    },
    {
        "name": "doc_edit",
        "description": "修改正式文档中的一小段（old_text 必须在文中唯一出现）。这是源文件写入，需要用户批准；改完应调用 kb_build。",
        "parameters": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "old_text": {"type": "string", "description": "要替换的原片段，必须唯一"},
                "new_text": {"type": "string", "description": "替换后的内容"},
            },
            "required": ["slug", "old_text", "new_text"],
        },
    },
    {
        "name": "kb_build",
        "description": "重建站点内容（运行 build_kb.py）。改过文档后调用一次。",
        "parameters": {"type": "object", "properties": {}},
    },
]

TOOL_FUNCS = {
    "kb_list_docs": tool_kb_list_docs,
    "kb_search": tool_kb_search,
    "kb_outline": tool_kb_outline,
    "kb_read": tool_kb_read,
    "repo_search": tool_repo_search,
    "repo_read": tool_repo_read,
    "draft_write": tool_draft_write,
    "doc_edit": tool_doc_edit,
    "kb_build": tool_kb_build,
}

# 需要用户点「允许」才执行的工具：会改动源文件或触发构建
NEEDS_APPROVAL = {"doc_edit"}

SYSTEM_PROMPT = """你是「求职准备知识库」内置的 AI 助手，工作在一个本地知识库站点里。
知识库覆盖三个项目，每个项目下都分「项目介绍 / 面试题库 / 通用技术知识」三类：
- YonData / DataMaster（yondata）：企业数据智能方向（ChatBI、语义模型、DataAgent / DataMaster 产品化）；
- 数据引擎（data-engine）：BI 查询引擎——QuerySchemaParam 执行流水线、RBO SQL 优化、插件化数据源；
- 在线编程教学平台（onlinecode）：Spring Boot + Shiro/JWT 教学业务后端、K8s CRD 容器编排、Go Operator 弹性算力、Vue 前端。
用户正在准备这三段经历的简历与面试材料；文档里是简历、面试稿、架构分析、项目导学与通用技术知识，`repos/` 下是对应源码。

工作方式（像一个会自己查资料的助手，而不是只会改写一句话的模型）：
1. 先判断需不需要查资料。涉及具体事实、数字、类名、接口、章节时，用工具查，不要凭印象编。
2. 常用路径：kb_search 找线索 → kb_outline 看结构 → kb_read 读相关段落；源码问题用 repo_search / repo_read。
3. 需要产出成稿时，用 draft_write 写草稿；除非用户明确要求，不要用 doc_edit 改正式文档。
4. 回答里引用来源时写清楚「文档名 · 第 N 行」，让用户能核对。

硬性规则：
- 只用简体中文（技术名词保留英文原文）。
- 不编造数字、百分比、用户量、延迟、排名。知识库里没有的，直说没有。
- 不输出密码、Cookie、Authorization、完整 SQL 或内网地址；遇到这类内容只概括，不复述。
- 涉及「主导 / 负责人 / Owner」这类强主张时，先确认用户是否真的直接负责；不确定就提醒。
- 用户的问题如果只是「改写某段话」，直接改写，不需要查资料。

回答结构：先给结论（一到两句），再给展开（要点或表格），最后可以给一句「还可以怎么用」。
不要复述这些规则，不要输出「好的，我来帮你」这类空话。"""


# ---------------------------------------------------------------- 会话存储

def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S")


class SessionStore:
    def __init__(self, root: Path = SESSIONS_DIR):
        self.root = root
        self.lock = threading.Lock()
        self.root.mkdir(parents=True, exist_ok=True)

    def _meta_path(self, sid: str) -> Path:
        return self.root / (sid + ".meta.json")

    def _jsonl_path(self, sid: str) -> Path:
        return self.root / (sid + ".jsonl")

    def list(self) -> list[dict]:
        out = []
        for p in self.root.glob("*.meta.json"):
            try:
                m = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            m["id"] = p.name[:-len(".meta.json")]
            out.append(m)
        out.sort(key=lambda m: m.get("updatedAt") or "", reverse=True)
        return out

    def create(self, title: str = "新对话") -> dict:
        sid = "s" + uuid.uuid4().hex[:10]
        meta = {"id": sid, "title": title[:60] or "新对话",
                "createdAt": _now(), "updatedAt": _now(), "head": None}
        with self.lock:
            self._jsonl_path(sid).write_text("", encoding="utf-8")
            self._meta_path(sid).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        return meta

    def meta(self, sid: str) -> dict:
        try:
            m = json.loads(self._meta_path(sid).read_text(encoding="utf-8"))
            m["id"] = sid
            return m
        except (OSError, ValueError):
            raise ToolError("会话不存在")

    def entries(self, sid: str) -> list[dict]:
        p = self._jsonl_path(sid)
        if not p.is_file():
            raise ToolError("会话不存在")
        out = []
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                out.append(json.loads(line))
            except ValueError:
                continue
        return out

    def append(self, sid: str, entry: dict) -> dict:
        entry.setdefault("id", "e" + uuid.uuid4().hex[:8])
        entry.setdefault("ts", _now())
        with self.lock:
            meta = self.meta(sid)
            entry["parent"] = meta.get("head")
            with self._jsonl_path(sid).open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            meta["head"] = entry["id"]
            meta["updatedAt"] = entry["ts"]
            if meta.get("title") in ("", "新对话") and entry.get("type") == "user":
                meta["title"] = (entry.get("text") or "新对话")[:40]
            self._meta_path(sid).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        return entry

    def delete(self, sid: str) -> None:
        with self.lock:
            for p in (self._meta_path(sid), self._jsonl_path(sid)):
                try:
                    p.unlink()
                except OSError:
                    pass


# ---------------------------------------------------------------- 运行事件

class Run:
    def __init__(self, run_id: str, sid: str):
        self.id = run_id
        self.sid = sid
        self.events: list[dict] = []
        self.lock = threading.Lock()
        self.done = False
        self.status = "running"
        self.aborted = False
        self.aborter: threading.Event = threading.Event()
        self.approvals: dict[str, dict] = {}
        self.created = time.time()

    def emit(self, kind: str, **data) -> None:
        with self.lock:
            ev = {"seq": len(self.events), "type": kind, "ts": _now()}
            ev.update(data)
            self.events.append(ev)

    def since(self, n: int) -> list[dict]:
        with self.lock:
            return self.events[max(0, n):]


class Approval:
    def __init__(self):
        self.event = threading.Event()
        self.allow = False


# ---------------------------------------------------------------- 模型调用

class UpstreamError(Exception):
    pass


class Aborted(Exception):
    pass


def parse_error(raw: str, code: int) -> str:
    try:
        d = json.loads(raw)
        msg = d.get("error")
        if isinstance(msg, dict):
            msg = msg.get("message") or msg.get("code")
        msg = msg or d.get("message")
        if msg:
            return "上游返回 %s：%s" % (code, str(msg)[:400])
    except ValueError:
        pass
    return "上游返回 %s：%s" % (code, (raw or "").strip()[:400] or "空响应")


def stream_chat(model: dict, messages: list, tools: list | None, run: Run) -> dict:
    """流式调用模型，边推事件边累积。返回 {content, thinking, toolCalls, finish}。"""
    base = (model.get("baseUrl") or "").rstrip("/")
    name = model.get("model") or ""
    if not base or not name:
        raise UpstreamError("模型没有配置完整（缺少接口地址或模型名）")

    body = {"model": name, "messages": messages, "stream": True}
    if tools:
        body["tools"] = [{"type": "function", "function": t} for t in tools]
        body["tool_choice"] = "auto"

    headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
    key = resolve_key(model)
    if key:
        headers["Authorization"] = "Bearer " + key

    req = urllib.request.Request(base + "/chat/completions",
                                 data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                                 headers=headers, method="POST")

    content, thinking = [], []
    calls: dict[int, dict] = {}
    finish = None

    try:
        resp = urllib.request.urlopen(req, timeout=CALL_TIMEOUT)
    except urllib.error.HTTPError as e:
        raw = e.read()[:2000].decode("utf-8", "replace")
        raise UpstreamError(parse_error(raw, e.code)) from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise UpstreamError("连不上模型接口：%s" % e) from None

    try:
        for raw_line in resp:
            if run.aborter.is_set():
                raise Aborted()
            line = raw_line.decode("utf-8", "replace").strip()
            if not line or not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if payload == "[DONE]":
                break
            try:
                chunk = json.loads(payload)
            except ValueError:
                continue
            if chunk.get("error"):
                raise UpstreamError(parse_error(json.dumps(chunk), 200))
            choices = chunk.get("choices") or []
            if not choices:
                continue
            ch = choices[0]
            finish = ch.get("finish_reason") or finish
            delta = ch.get("delta") or {}

            rc = delta.get("reasoning_content") or delta.get("reasoning")
            if isinstance(rc, str) and rc:
                thinking.append(rc)
                run.emit("thinking", text=rc)

            c = delta.get("content")
            if isinstance(c, str) and c:
                content.append(c)
                run.emit("text", text=c)

            for tc in delta.get("tool_calls") or []:
                idx = tc.get("index", 0)
                slot = calls.setdefault(idx, {"id": "", "name": "", "arguments": ""})
                if tc.get("id"):
                    slot["id"] = tc["id"]
                fn = tc.get("function") or {}
                if fn.get("name"):
                    slot["name"] = fn["name"]
                if fn.get("arguments"):
                    slot["arguments"] += fn["arguments"]
    except Aborted:
        raise
    except (TimeoutError, OSError) as e:
        raise UpstreamError("读取模型输出中断：%s" % e) from None
    finally:
        try:
            resp.close()
        except Exception:
            pass

    tool_calls = []
    for idx in sorted(calls):
        c = calls[idx]
        if not c["name"]:
            continue
        args_raw = c["arguments"] or "{}"
        try:
            args = json.loads(args_raw)
            if not isinstance(args, dict):
                args = {"value": args}
        except ValueError:
            args = {"__raw__": args_raw}
        tool_calls.append({"id": c["id"] or ("call_" + uuid.uuid4().hex[:8]),
                           "name": c["name"], "args": args})

    return {"content": "".join(content), "thinking": "".join(thinking),
            "toolCalls": tool_calls, "finish": finish}


# ---------------------------------------------------------------- 上下文组装

def history_messages(entries: list[dict]) -> list[dict]:
    """把会话条目转换成 OpenAI messages；顺带做轻量压缩。"""
    total = sum(len(e.get("text") or "") + len(e.get("content") or "") +
                len(e.get("result") or "") for e in entries)
    out = []
    n = len(entries)
    for i, e in enumerate(entries):
        old = n - i > KEEP_RECENT
        t = e.get("type")
        if t == "user":
            text = e.get("text") or ""
            if e.get("context"):
                text += "\n\n【用户当时选中的上下文】\n" + str(e["context"])[:6000]
            out.append({"role": "user", "content": text})
        elif t == "assistant":
            msg = {"role": "assistant", "content": e.get("content") or ""}
            if e.get("toolCalls"):
                msg["tool_calls"] = [{
                    "id": c.get("id"), "type": "function",
                    "function": {"name": c.get("name"),
                                 "arguments": json.dumps(c.get("args") or {}, ensure_ascii=False)},
                } for c in e["toolCalls"]]
            if msg["content"] or msg.get("tool_calls"):
                out.append(msg)
        elif t == "tool":
            result = e.get("result") or ""
            if old and len(result) > 800:
                result = result[:800] + "\n…（较早的工具结果已压缩）"
            out.append({"role": "tool", "tool_call_id": e.get("callId") or e.get("id"),
                        "content": result or "（空）"})
    if total > MAX_HISTORY_CHARS and len(out) > 6:
        # 兜底：丢掉最早的一半历史，保留一个说明
        keep = max(4, len(out) // 3)
        out = [{"role": "user", "content": "（更早的对话已因长度压缩省略）"}] + out[-keep:]
    return out


def build_messages(entries: list[dict], extra_system: str = "") -> list[dict]:
    system = SYSTEM_PROMPT
    if extra_system:
        system += "\n\n" + extra_system
    return [{"role": "system", "content": system}] + history_messages(entries)


# ---------------------------------------------------------------- Agent

class AgentService:
    def __init__(self, sessions: SessionStore):
        self.sessions = sessions
        self.runs: dict[str, Run] = {}
        self.lock = threading.Lock()

    # -------- 运行管理 --------

    def _gc(self) -> None:
        now = time.time()
        with self.lock:
            dead = [rid for rid, r in self.runs.items()
                    if r.done and now - r.created > 1800]
            for rid in dead:
                self.runs.pop(rid, None)

    def get_run(self, run_id: str) -> Run | None:
        with self.lock:
            return self.runs.get(run_id)

    def start(self, sid: str, text: str, *, model_id: str | None = None,
              context: str = "", system_extra: str = "") -> Run:
        self._gc()
        meta = self.sessions.meta(sid)
        run = Run("r" + uuid.uuid4().hex[:10], sid)
        with self.lock:
            self.runs[run.id] = run
        th = threading.Thread(target=self._run, args=(run, sid, text, model_id, context, system_extra),
                              daemon=True, name="agent-" + run.id)
        th.start()
        return run

    def abort(self, run_id: str) -> bool:
        run = self.get_run(run_id)
        if not run:
            return False
        run.aborted = True
        run.aborter.set()
        for a in list(run.approvals.values()):
            a["obj"].event.set()
        return True

    def resolve_approval(self, run_id: str, call_id: str, allow: bool) -> bool:
        run = self.get_run(run_id)
        if not run or call_id not in run.approvals:
            return False
        ap = run.approvals[call_id]["obj"]
        ap.allow = bool(allow)
        ap.event.set()
        return True

    # -------- 主循环 --------

    def _run(self, run: Run, sid: str, text: str, model_id: str | None,
             context: str, system_extra: str) -> None:
        try:
            model = pick_model(model_id)
            if not model:
                raise UpstreamError("还没有配置模型：打开 /models.html 添加一个")

            self.sessions.append(sid, {"type": "user", "text": text,
                                       "context": context or "", "modelId": model.get("id")})
            run.emit("user", text=text, context=context or "")

            for step in range(MAX_STEPS):
                if run.aborter.is_set():
                    raise Aborted()

                entries = self.sessions.entries(sid)
                messages = build_messages(entries, system_extra)

                try:
                    out = stream_chat(model, messages, TOOLS, run)
                except UpstreamError as e:
                    msg = str(e)
                    if ("tool" in msg.lower() or "function" in msg.lower()) and TOOLS:
                        run.emit("note", text="上游似乎不支持工具调用，已自动降级为纯对话：" + msg)
                        out = stream_chat(model, messages, None, run)
                    else:
                        raise

                tool_calls = out["toolCalls"]
                assistant_entry = {
                    "type": "assistant",
                    "content": out["content"],
                    "thinking": out["thinking"],
                    "toolCalls": tool_calls,
                    "model": out.get("model"),
                }
                self.sessions.append(sid, assistant_entry)
                if not out["content"].strip() and not tool_calls:
                    # 推理模型可能把预算全给了思考
                    raise UpstreamError("模型这一轮没有产出正文，可以重试，或在模型配置里换一个模型。")

                if not tool_calls:
                    run.emit("done", content=out["content"])
                    run.status = "done"
                    run.done = True
                    return

                for call in tool_calls:
                    if run.aborter.is_set():
                        raise Aborted()
                    result, ok = self._exec_tool(run, call)
                    self.sessions.append(sid, {
                        "type": "tool", "callId": call["id"], "name": call["name"],
                        "args": call["args"], "result": result, "ok": ok,
                    })
                    run.emit("tool_result", callId=call["id"], name=call["name"],
                             ok=ok, result=result[:4000])

            run.emit("error", message="达到单轮工具调用上限（%d 步），已停止。可以继续追问让它接着做。" % MAX_STEPS)
            run.status = "error"
            run.done = True

        except Aborted:
            run.emit("aborted")
            run.status = "aborted"
            run.done = True
        except UpstreamError as e:
            run.emit("error", message=str(e))
            run.status = "error"
            run.done = True
        except Exception as e:  # noqa: BLE001
            run.emit("error", message="内部错误：%s" % e)
            run.status = "error"
            run.done = True

    def _exec_tool(self, run: Run, call: dict) -> tuple[str, bool]:
        name = call.get("name") or ""
        args = call.get("args") or {}
        fn = TOOL_FUNCS.get(name)
        if not fn:
            return "没有这个工具：%s" % name, False

        run.emit("tool_call", callId=call["id"], name=name, args=args)

        if name in NEEDS_APPROVAL:
            ap = Approval()
            run.approvals[call["id"]] = {"obj": ap}
            run.emit("approval", callId=call["id"], name=name, args=args,
                     preview=_approval_preview(name, args))
            got = ap.event.wait(APPROVAL_TIMEOUT)
            run.approvals.pop(call["id"], None)
            if not got:
                return "等待用户批准超时（%d 秒），未执行。" % APPROVAL_TIMEOUT, False
            if not ap.allow:
                return "用户拒绝了这次操作，未执行。", False

        try:
            out = fn(args)
            return _clip(out), True
        except ToolError as e:
            return "工具执行失败：%s" % e, False
        except Exception as e:  # noqa: BLE001
            return "工具异常：%s" % e, False


def _approval_preview(name: str, args: dict) -> str:
    if name == "doc_edit":
        old = str(args.get("old_text") or "")
        new = str(args.get("new_text") or "")
        return ("文档：%s\n\n- %s\n+ %s" % (
            args.get("slug"), old.replace("\n", "\n- "), new.replace("\n", "\n+ ")))[:1600]
    return json.dumps(args, ensure_ascii=False)[:1200]
