#!/usr/bin/env python3
"""把各项目文档目录编译成一个 site/content.js。

文档按「项目 → 三个分区」组织（分组表在 kb_groups.py）：
    项目介绍 / 面试题库 / 通用技术知识

用法：
    python tools/build_kb.py            # 生成 content.js
    python tools/build_kb.py --check    # 只校验不写盘
"""
from __future__ import annotations

import json
import re
import sys
import html as html_lib
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from kb_groups import PROJECTS, SECTIONS  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]          # di-workspace
OUT_FILE = Path(__file__).resolve().parents[1] / "site" / "content.js"

# 不作为文档编译的源文件（README 是工程说明，导航页由站点首页取代；
# 简历经历介绍 是 PPT 导出的旁路文稿，图片在 _files 目录，不进站点）
EXCLUDE = {"README", "导航", "简历经历介绍"}


def proj_dirs(proj: dict) -> list[str]:
    return proj.get("dirs") or [proj["dir"]]


def src_dir(name: str) -> Path:
    return ROOT / "docs" / name


def first_h1(text: str) -> str | None:
    in_fence = False
    for line in text.splitlines():
        if re.match(r"^\s*(```|~~~)", line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        m = re.match(r"^#\s+(.+)$", line)
        if m:
            return m.group(1).strip()
    return None


def count_fenced(text: str, lang: str) -> int:
    return len(re.findall(rf"^```{lang}\s*$", text, flags=re.M))


def doc_path(base: Path, slug: str) -> Path | None:
    """同一个 slug 允许是 .md 或 .html，后者用于富排版文档。"""
    for ext in (".md", ".html"):
        p = base / (slug + ext)
        if p.is_file():
            return p
    return None


def html_text(text: str) -> str:
    text = re.sub(r"<(script|style)[^>]*>[\s\S]*?</\1>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html_lib.unescape(text)).strip()


def html_title(text: str) -> str | None:
    m = re.search(r"<h1[^>]*>([\s\S]*?)</h1>", text, flags=re.I)
    if m and html_text(m.group(1)):
        return html_text(m.group(1))
    m = re.search(r"<title[^>]*>([\s\S]*?)</title>", text, flags=re.I)
    return html_text(m.group(1)) if m else None


def md_plain(text: str) -> str:
    """统计字数用的纯文本：内嵌 HTML 块只保留文字，不把标签算进正文。"""
    return re.sub(
        r"<!--\s*kb:html\s*-->([\s\S]*?)<!--\s*/\s*kb:html\s*-->",
        lambda m: html_text(m.group(1)),
        text,
    )


def html_headings(text: str) -> list[dict]:
    out = []
    for m in re.finditer(r"<h([23])([^>]*)>([\s\S]*?)</h\1>", text, flags=re.I):
        label = html_text(m.group(3))
        if label:
            out.append({"level": int(m.group(1)), "text": label})
    return out


def md_links(text: str) -> list[str]:
    """返回文档里所有相对 .md 链接的目标（不含锚点）。"""
    out = []
    for m in re.finditer(r"\[[^\]]*\]\(([^)]+)\)", text):
        href = m.group(1).strip()
        if href.startswith(("http://", "https://", "#", "mailto:")):
            continue
        target = href.split("#")[0]
        if target.endswith(".md"):
            out.append(target)
    return out


def planned_rows() -> list[tuple[str, str, str, str]]:
    """展开为 (project_id, section_key, subgroup_title, slug)。"""
    rows = []
    for proj in PROJECTS:
        for sec_key, _sec_title, _icon in SECTIONS:
            for sub_title, slugs in proj["sections"].get(sec_key, []):
                for slug in slugs:
                    rows.append((proj["id"], sec_key, sub_title, slug))
    return rows


def check_coverage() -> None:
    rows = planned_rows()
    ok = True

    seen: dict[str, str] = {}
    for pid, _sk, _sub, slug in rows:
        if slug in seen:
            print("✗ 重复归属：%s（%s / %s）" % (slug, seen[slug], pid))
            ok = False
        seen[slug] = pid

    for proj in PROJECTS:
        dirs = [src_dir(d) for d in proj_dirs(proj)]
        bad_dirs = [d for d in dirs if not d.is_dir()]
        if bad_dirs:
            print("✗ 源目录不存在：%s" % "、".join(str(d) for d in bad_dirs))
            ok = False
            continue
        available = set()
        for base in dirs:
            available |= {p.stem for p in base.glob("*.md")}
            available |= {p.stem for p in base.glob("*.html")}
        available -= EXCLUDE
        planned = {slug for pid, _sk, _sub, slug in rows if pid == proj["id"]}
        missing = available - planned
        ghost = {s for s in planned if not any(doc_path(base, s) for base in dirs)}
        if missing:
            print("✗ %s 有文档未归入任何分区：%s" % (proj["name"], "、".join(sorted(missing))))
            ok = False
        if ghost:
            print("✗ %s 分组表引用了不存在的文件：%s" % (proj["name"], "、".join(sorted(ghost))))
            ok = False

    if not ok:
        sys.exit(1)


def main() -> None:
    check_coverage()

    docs: dict[str, dict] = {}
    total_chars = 0
    total_mermaid = 0
    total_code = 0
    broken_links: list[tuple[str, str]] = []

    proj_by_id = {p["id"]: p for p in PROJECTS}
    rows = planned_rows()
    for slug in dict.fromkeys(r[3] for r in rows):
        pid, sec_key, sub_title, _ = next(r for r in rows if r[3] == slug)
        proj = proj_by_id[pid]
        dirs = [src_dir(d) for d in proj_dirs(proj)]
        path = next((p for b in dirs for p in [doc_path(b, slug)] if p), None)
        if path is None:
            continue
        text = path.read_text(encoding="utf-8")
        is_html = path.suffix.lower() == ".html"
        if is_html:
            plain = html_text(text)
            n_mmd = len(re.findall(r'<pre[^>]*class="[^"]*mermaid', text, flags=re.I))
            n_code = max(0, len(re.findall(r"<pre\b", text, flags=re.I)) - n_mmd)
            title = html_title(text) or slug
            headings = html_headings(text)
        else:
            plain = md_plain(text)
            n_mmd = count_fenced(text, "mermaid")
            n_code = count_fenced(text, "") - n_mmd
            title = first_h1(text) or slug
            headings = []
            for target in md_links(text):
                if not (path.parent / target).exists():
                    # 跨目录链接（../data-engine/xxx.md）按文件名解析，目标在别处也算有效
                    name = target.split("/")[-1]
                    if not any((src_dir(d) / name).is_file() for p in PROJECTS for d in proj_dirs(p)):
                        broken_links.append((slug, target))

        docs[slug] = {
            "slug": slug,
            "title": title,
            "chars": len(plain),
            "mermaid": n_mmd,
            "codeBlocks": n_code,
            "source": "docs/%s/%s%s" % (path.parent.name, slug, path.suffix),
            "format": "html" if is_html else "md",
            "headings": headings,
            "project": pid,
            "section": sec_key,
            "subgroup": sub_title,
            "body": text,
        }
        total_chars += len(plain)
        total_mermaid += n_mmd
        total_code += n_code

    groups = []
    for proj in PROJECTS:
        for sec_key, sec_title, icon in SECTIONS:
            subs = proj["sections"].get(sec_key) or []
            slugs = [s for _t, items in subs for s in items]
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
                "subgroups": [{"title": t, "docs": items} for t, items in subs],
            })

    payload = {
        "generatedAt": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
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
            "brokenLinks": len(broken_links),
        },
    }

    js = "window.KB_CONTENT = " + json.dumps(payload, ensure_ascii=False, indent=0) + ";\n"

    if "--check" in sys.argv:
        old = OUT_FILE.read_text(encoding="utf-8") if OUT_FILE.exists() else ""
        print("检查模式：内容" + ("有差异" if old != js else "无差异"))
    else:
        OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
        OUT_FILE.write_text(js, encoding="utf-8")

    print("=" * 46)
    print(f"项目数        {len(PROJECTS)}")
    print(f"文档数        {len(docs)}")
    print(f"总字符        {total_chars:,}")
    print(f"mermaid 块    {total_mermaid}")
    print(f"代码块        {total_code}")
    print(f"断链          {len(broken_links)}")
    for slug, target in broken_links:
        print(f"  - {slug} -> {target}")
    print(f"输出          {OUT_FILE.relative_to(ROOT)}")
    print(f"体积          {len(js.encode('utf-8')) / 1024:.0f} KB")
    print("=" * 46)


if __name__ == "__main__":
    main()
