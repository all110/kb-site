# 后端知识库

工作经历、常用知识点补充、算法专栏、应聘公司笔面、AI 专栏、系统设计场景题的离线资料站：
每栏按栏目分区（算法专栏为「专栏导览 / 面试题单 / 知识框架」），共 515 篇文档。
参考 PandaWiki 重做的前台：顶栏 + 项目导航 + 目录树 + 正文 + 本文目录，
含站内检索、检索问答、思维导图、阅读进度与续学、深色主题、mermaid 架构图。

本目录是静态前端：优先调用 CloudBase 后端 `/api`（地址见 `assets/api-config.js`），不可用时自动回退 `content.js`，阅读进度与评论转存浏览器本地。

> 本目录是构建产物，由 `docs/yondata-kb/tools/build_site_dist.py --target github` 生成于 2026-12-09。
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
