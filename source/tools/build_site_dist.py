#!/usr/bin/env python3
"""把知识库站点打包成可直接发布的纯静态目录。

两种目标（默认 github）：

    github  →  docs/yondata-kb/dist/gh-pages/   可直接推 GitHub，用 Pages 或
               EdgeOne Pages / Vercel / Netlify 从仓库拉取构建
    cos     →  docs/yondata-kb/dist/site/       腾讯云 COS / 云开发上传目录

产物：
    index.html            首页（未包含 AI 与模型配置入口：托管环境没有后端）
    404.html              错误页（自带样式，不依赖 assets）
    content.js            文档内容
    assets/*.js|css       前端脚本与样式
    standalone/*.html     独立长页
    .nojekyll             GitHub Pages 用：跳过 Jekyll 处理
    README.md             发布说明（github 目标）/ 上传说明（cos 目标）

做了什么改动（只改产物，不动源文件）：
    1. 注入 window.KB_STATIC，前端跳过 /api 探测，直接读 content.js；
       阅读进度与评论退回 localStorage，控制台入口隐藏；
    2. 站点已屏蔽内置 AI，ai.js / agent.js 与旧版 app.js / comments.js 不打包；
    3. 不附带 models.html（托管环境没有本地服务）；
    4. 生成 404.html（GitHub Pages / COS 静态网站都用它）。

用法：
    python docs/yondata-kb/tools/build_site_dist.py                # → dist/gh-pages
    python docs/yondata-kb/tools/build_site_dist.py --out D:/kb    # 指定目录
    python docs/yondata-kb/tools/build_site_dist.py --target cos   # 腾讯云目录
    python docs/yondata-kb/tools/build_site_dist.py --git          # 额外 git init + 首次提交
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime
from pathlib import Path

KB_DIR = Path(__file__).resolve().parent.parent        # docs/yondata-kb
SITE_DIR = KB_DIR / "site"
DEFAULT_OUT = {
    "github": KB_DIR / "dist" / "gh-pages",
    "cos": KB_DIR / "dist" / "site",
}

COPY = ["index.html", "private.html", "content.js", "assets", "standalone"]
# 站点已屏蔽内置 AI：这两个脚本不打包，源码保留在 site/assets/ 以便恢复
SKIP_ASSETS = {"ai.js", "agent.js", "app.js", "comments.js", "yuque-tangw3"}


# 本地私有栏目：只在本地 API/预览中可见，不进入发布产物（版权/保密原因）
PRIVATE_PROJECTS = {"yuque-sd"}
PRIVATE_DOCS = {"笔试题-易盛信息科技-2026"}


def strip_private_projects(path: Path) -> None:
    """从 content.js 中移除私有项目，并重算统计。"""
    if not path.exists():
        return
    text = path.read_text(encoding="utf-8")
    prefix = "window.KB_CONTENT = "
    if not text.startswith(prefix):
        return
    payload = text[len(prefix):].strip().rstrip(";")
    import json

    data = json.loads(payload)
    private = set(PRIVATE_PROJECTS)
    removed = [slug for slug, d in data.get("docs", {}).items()
               if d.get("project") in private or slug in PRIVATE_DOCS]
    if not removed:
        return
    for slug in removed:
        data["docs"].pop(slug, None)
    gone = set(removed)
    groups = []
    for g in data.get("groups", []):
        if g.get("project") in private:
            continue
        g["docs"] = [s for s in g.get("docs", []) if s not in gone]
        for sub in g.get("subgroups", []):
            sub["docs"] = [s for s in sub.get("docs", []) if s not in gone]
        g["subgroups"] = [sub for sub in g.get("subgroups", []) if sub.get("docs")]
        if g["docs"]:
            groups.append(g)
    data["groups"] = groups
    data["projects"] = [p for p in data.get("projects", []) if p.get("id") not in private]
    stats = data.setdefault("stats", {})
    stats["docCount"] = len(data["docs"])
    stats["chars"] = sum(d.get("chars", 0) for d in data["docs"].values())
    stats["mermaid"] = sum(d.get("mermaid", 0) for d in data["docs"].values())
    stats["codeBlocks"] = sum(d.get("codeBlocks", 0) for d in data["docs"].values())
    path.write_text(prefix + json.dumps(data, ensure_ascii=False, indent=0) + ";" + chr(10), encoding="utf-8")
    print("  私有栏目已从发布内容移除：%d 篇" % len(removed))


STATIC_BANNER = (
    '<script>window.KB_STATIC = true;</script>\n'
)


def pack_zip(out: Path, files: list[Path]) -> Path:
    """打一个不带上层目录的 zip：解压后就是站点根，适合 EdgeOne Pages / 云开发拖拽上传。

    README-部署.md 是给本地看上传步骤的，不进 zip，免得公开站点上多一份部署说明。
    """
    zip_path = out.parent / "kb-site.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            rel = p.relative_to(out).as_posix()
            if rel.startswith("README"):
                continue
            zf.write(p, rel)
    return zip_path


def write_404(out: Path) -> None:
    html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>页面不存在 · 后端知识库</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;background:#fbfcfe;color:#141a22}
  .box{text-align:center;padding:32px;max-width:420px}
  .box h1{font-size:22px;margin:0 0 10px}
  .box p{color:#4d5866;margin:0 0 20px;line-height:1.7}
  .box a{display:inline-block;padding:8px 18px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:600}
  .box a:hover{background:#1d4ed8}
</style>
</head>
<body>
<div class="box">
  <h1>页面不存在</h1>
  <p>链接可能已经变了，或者文档被重新分组。<br>站内导航都在首页。</p>
  <a href="./">回到首页</a>
</div>
</body>
</html>
"""
    (out / "404.html").write_text(html, encoding="utf-8")


def content_summary() -> tuple[int, str]:
    """从 content.js 读取文档数与栏目名，供发布说明使用。"""
    try:
        raw = (SITE_DIR / "content.js").read_text(encoding="utf-8")
        payload = json.loads(raw.split("=", 1)[1].strip().rstrip(";"))
        names = [p.get("name", "") for p in payload.get("projects", [])]
        return len(payload.get("docs", {})), "、".join([n for n in names if n])
    except Exception:
        return 0, ""


def gh_readme(out: Path) -> None:
    doc_count, project_names = content_summary()
    text = f"""# 后端知识库

{project_names or "YonData、数据引擎、在线编程、常用知识点与算法专栏"}的离线资料站：
每栏按栏目分区（算法专栏为「专栏导览 / 面试题单 / 知识框架」），共 {doc_count or "若干"} 篇文档。
参考 PandaWiki 重做的前台：顶栏 + 项目导航 + 目录树 + 正文 + 本文目录，
含站内检索、检索问答、思维导图、阅读进度与续学、深色主题、mermaid 架构图。

本目录是静态前端：优先调用 CloudBase 后端 `/api`（地址见 `assets/api-config.js`），不可用时自动回退 `content.js`，阅读进度与评论转存浏览器本地。

> 本目录是构建产物，由 `docs/yondata-kb/tools/build_site_dist.py --target github` 生成于 {datetime.now():%Y-%m-%d}。
> **不要手改这里的文件**，下次构建会覆盖。

## 直接看

纯静态、hash 路由，双击 `index.html` 就能打开；也可以起个本地服务：

```bash
python -m http.server 8000
```

## 发布（任选一种，都是从这个仓库拉）

| 方式 | 怎么做 |
|---|---|
| **GitHub Pages** | Settings → Pages → Source 选 `Deploy from a branch`，分支 `main`，目录 `/ (root)`。访问 `https://<用户名>.github.io/<仓库名>/` |
| **EdgeOne Pages / Vercel / Netlify** | 新建项目 → 连这个仓库 → 构建命令留空、输出目录填 `/` |
| **腾讯云 COS / 云开发** | 把仓库里的文件下载下来上传即可；那是 `--target cos` 产物的同类内容 |

`.nojekyll` 已包含，GitHub Pages 不会走 Jekyll 处理，`assets/` 与中文文件名都能正常访问。

> 国内网络下 `github.com:443` 常常连不上而 `api.github.com` 正常。如果 `git push` 卡在
> 「Could not connect」，把下面的配置加进 `~/.ssh/config` 走 443 端口，通常能通：
>
> ```sshconfig
> Host github.com
>   HostName ssh.github.com
>   Port 443
>   User git
> ```
>
> 若仍失败，换 EdgeOne Pages / Vercel 连 GitHub 仓库，或直接把本目录上传到腾讯云 COS。

## 站点功能

站内检索、检索问答、文档浏览、思维导图、文档评论、阅读进度与续学、深色主题都完全可用。

静态托管时没有后端，页面会自动回退：
- 文档来自 `content.js`；
- 阅读进度与评论存浏览器 localStorage；
- 控制台入口隐藏（需要 `tools/wiki_server.py` 才可用）。

**内置 AI 已屏蔽**（`ai.js` / `agent.js` 不打包）；检索问答只做关键词检索，不调用大模型。

## 更新

在源工作区改完 Markdown 后：

```bash
python docs/yondata-kb/tools/build_kb.py                    # Markdown → content.js
python docs/yondata-kb/tools/build_site_dist.py --target github --git
cd docs/yondata-kb/dist/gh-pages && git push origin main    # 推到发布仓库
```

只有 `content.js` 会随文档变化，其他文件基本不动，所以每次提交都很小。
"""
    (out / "README.md").write_text(text, encoding="utf-8")
    (out / ".nojekyll").write_text("", encoding="utf-8")


def git_snapshot(out: Path) -> None:
    """在产物目录里维护一个独立仓库；重复构建只追加一次提交，历史不动。"""
    run = lambda *a: subprocess.run(["git", "-C", str(out), *a], check=True,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    text=True, encoding="utf-8", errors="replace")
    if not (out / ".git").exists():
        run("init", "-b", "main")
    run("add", "-A")
    dirty = subprocess.run(["git", "-C", str(out), "status", "--porcelain"],
                           stdout=subprocess.PIPE, text=True,
                           encoding="utf-8", errors="replace").stdout.strip()
    if not dirty:
        return
    run("-c", "user.name=zhengjiaming",
        "-c", "user.email=zhengjiaming@yonyou.com",
        "commit", "-m", f"chore(kb): 静态站点快照 {datetime.now():%Y-%m-%d}")


def deploy_readme(out: Path) -> None:
    text = f"""# 上传说明（腾讯云）

> 本目录是构建产物，由 `docs/yondata-kb/tools/build_site_dist.py --target cos` 生成于 {datetime.now():%Y-%m-%d %H:%M}。
> 直接上传本目录**里面**的文件，不要上传外层目录本身。

### 产物一行看清

| 文件 | 上传去哪 |
|---|---|
| 本目录里的 `index.html`、`404.html`、`content.js`、`assets/`、`standalone/` | COS / EdgeOne / 云开发：上传目录，保持结构 |
| 外层 `../kb-site.zip` | EdgeOne Pages / CloudBase：直接拖拽压缩包，解压后即站点根 |

### 上传前自检

本目录是纯静态的：所有脚本都用相对路径，没有 `fetch` 取本地文件，也没有 SPA 重写需求
（hash 路由）。所以上传后不需要任何 Node / Python 运行时。
如果页面空白，99% 是 `content.js` 的 Content-Type 不对，或者 `assets/` 没跟着上传。

## 一、选一种托管方式

| 方式 | 适合 | 需要什么 |
|---|---|---|
| **COS 静态网站** | 最简单，预算低 | 一个存储桶 + 开启静态网站 |
| **EdgeOne 静态加速 / Pages** | 要 CDN、要自定义域名、要 HTTPS | 域名 + 备案（中国大陆） |
| **云开发 CloudBase 静态托管** | 想和云函数一起放 | 开通云开发环境 |

下面按 **COS 静态网站**写，其他两种在控制台的「上传文件」页操作相同。

## 二、COS 静态网站上传步骤

1. 控制台 → 对象存储 → 创建存储桶
   - 地域：就近选（如 `ap-guangzhou`）
   - 访问权限：**公有读私有写**
   - 不要勾选「开启版本控制」（静态站点不需要）
2. 进入存储桶 → 基础配置 → **静态网站** → 开启
   - 索引文档：`index.html`
   - 错误文档：`404.html`
3. 文件列表 → 上传文件 / 上传文件夹
   - 把本目录下的 `index.html`、`404.html`、`content.js`、`assets/`、`standalone/` 全部上传
   - 保持目录结构（`assets/` 下的文件必须在 `assets/` 里）
   - `standalone/` 里是独立长页 `interview-data-engine.html`（引擎面试题库单页版，自带样式，
     不含任何外部依赖），不传也不影响主站
4. 回到「静态网站」页，复制**访问节点**（形如 `https://xxx.cos-website.ap-guangzhou.myqcloud.com`）

## 三、必须配的几项

| 项 | 值 | 为什么 |
|---|---|---|
| Content-Type | `.js` → `application/javascript`，`.css` → `text/css`，`.html` → `text/html; charset=utf-8` | 不配的话浏览器会把 content.js 当纯文本，页面空白 |
| 缓存 | `content.js`、`index.html` 用 `no-cache`；`assets/` 下可长缓存 | 文档更新后能立刻看到 |
| 自定义域名 | 可选；大陆地域需要域名备案 | 用默认域名也能访问 |

> COS 上传时会按扩展名自动推断 Content-Type。如果上传后发现页面空白，
> 先在浏览器 DevTools 的 Network 里看 `content.js` 的响应类型是不是 `text/html`——是的话就是 Content-Type 没对。
> 没有 `bc` 之类工具也没关系，用 COS 控制台的「文件详情」能直接看到 Content-Type。

## 四、用 coscli 命令行上传（可选，比控制台稳）

装好 [coscli](https://cloud.tencent.com/document/product/436/63144) 并 `coscli config add` 之后：

```bash
# 全量首次上传（-r 递归，保持目录结构）
coscli cp docs/yondata-kb/dist/site/ cos://<桶名>-<APPID>/ -r

# 之后只更新内容
coscli cp docs/yondata-kb/dist/site/content.js cos://<桶名>-<APPID>/content.js
```

`coscli cp` 默认按扩展名设置 Content-Type；如果桶里已有的 `content.js` 类型不对，
在控制台文件详情里手动改成 `application/javascript` 一次即可。

## 五、站点能力

| 能力 | 托管版 |
|---|---|
| 站内检索 / 检索问答（关键词） | ✅ 前端本地检索 |
| 文档浏览 / 思维导图 / 深色主题 | ✅ 数据来自 content.js |
| 文档评论（引用、标已解决、导出 Markdown） | ✅ 有后端时存 CloudBase PostgreSQL，跨设备同步 |
| 阅读进度 / 首页续学 | ✅ 有后端时存 CloudBase PostgreSQL |
| 控制台 | ✅ API 模式下可用（云端 `kb-api` 或本地 `wiki_server.py`） |
| 内置 AI（改写 / 助手） | ❌ 已屏蔽，`ai.js` / `agent.js` 不打包 |

新前台参考 PandaWiki 的形态（顶栏 + 项目导航 + 目录树 + 正文 + 本文目录），
所有数据访问都先试 `/api/*`，静态托管时自动回退到 `content.js` + localStorage。

## 六、更新文档

本地改完 Markdown 后：

```bash
python docs/yondata-kb/tools/build_kb.py          # 重新生成 content.js
python docs/yondata-kb/tools/build_site_dist.py   # 重新打包 dist/site
```

然后只上传变化了的 `content.js`（和新增/改名的 html）即可，其他文件没变不用重传。
"""
    (out / "README-部署.md").write_text(text, encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser(description="把知识库站点打包成可发布的纯静态目录")
    ap.add_argument("--target", choices=["github", "cos"], default="github",
                    help="github：可推 GitHub 的目录（默认）；cos：腾讯云上传目录")
    ap.add_argument("--out", default=None, help="输出目录，默认按 --target 决定")
    ap.add_argument("--keep-models", action="store_true",
                    help="保留模型配置页（仅在恢复内置 AI 且自建 kb_server.py 时需要）")
    ap.add_argument("--no-zip", action="store_true",
                    help="不生成 zip（cos 目标默认生成，给 EdgeOne Pages 拖拽用）")
    ap.add_argument("--git", action="store_true",
                    help="在输出目录里 git init 并做首次提交，之后可直接 push")
    args = ap.parse_args()

    out = Path(args.out or DEFAULT_OUT[args.target]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    # Windows 上只要有个 shell 的 cwd 停在这个目录里，rmdir 就会报 WinError 32；
    # 清空内容而不是删目录本身，既避开这个锁，也不会留下半新半旧的产物。
    # .git 要留着：重复构建不能把发布仓库的历史清掉。
    for child in out.iterdir():
        if child.name == ".git":
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()

    for name in COPY:
        src = SITE_DIR / name
        dst = out / name
        if src.is_dir():
            shutil.copytree(src, dst, ignore=shutil.ignore_patterns(*SKIP_ASSETS))
        else:
            shutil.copy2(src, dst)

    # 中文文件名在 COS / EdgeOne 上会被 URL 编码成一长串，改成语义化的 ASCII 名（页面内的中文标题不变）
    rename_map = {
        "standalone/面试题库-数据引擎.html": "standalone/interview-data-engine.html",
    }
    for old, new in rename_map.items():
        p = out / old
        if p.exists():
            p.rename(out / new)

    # 发布产物不含本地私有栏目（如加密语雀专栏）
    strip_private_projects(out / "content.js")

    # index.html：在其它脚本之前声明静态模式（内置 AI 已从站点屏蔽，不再需要额外 patch）
    idx = out / "index.html"
    html = idx.read_text(encoding="utf-8")
    # 不再注入 window.KB_STATIC：前端会先尝试 api-config.js 里的云端 /api，
    # 失败才回退 content.js；保留静态标记会让有后端的托管环境也被锁死在静态模式。
    idx.write_text(html, encoding="utf-8")

    if args.keep_models:
        shutil.copy2(SITE_DIR / "models.html", out / "models.html")
    else:
        (out / "models.html").unlink(missing_ok=True)

    write_404(out)
    if args.target == "github":
        gh_readme(out)
    else:
        deploy_readme(out)

    files = sorted(p for p in out.rglob("*") if p.is_file() and ".git" not in p.parts)
    total = sum(p.stat().st_size for p in files)
    zip_path = None
    if args.target == "cos" and not args.no_zip:
        zip_path = pack_zip(out, files)
    if args.git:
        git_snapshot(out)
    print("=" * 52)
    print(f"输出目录  {out}   （target={args.target}）")
    print(f"文件数    {len(files)}")
    print(f"总体积    {total / 1024 / 1024:.2f} MB")
    for p in files:
        print(f"  {p.relative_to(out).as_posix():40s} {p.stat().st_size / 1024:8.1f} KB")
    if zip_path:
        print(f"压缩包    {zip_path}  {zip_path.stat().st_size / 1024 / 1024:.2f} MB")
    print("=" * 52)
    if args.target == "github":
        print("推送：cd 到上面的目录，git remote add origin <你的 GitHub 仓库>，git push -u origin main")
        print("      GitHub Pages 选 main 分支 / 根目录；详见该目录的 README.md。")
    else:
        print("上传：把上面这些文件按原目录结构传到 COS / EdgeOne 即可，")
        print("      索引文档 index.html，错误文档 404.html。详见该目录的 README-部署.md。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
