# 15 · CloudBase 接入 — 部署与后续

> **状态**：前后端均已上线（2026-12-01）
> **范围**：知识库站点接入腾讯云 CloudBase（云开发），以静态网站托管为第一步
> **一句话**：静态站托管在 CloudBase，后端 API 跑在 Event Function + PostgreSQL；前端优先走云端 `/api`，连不上时自动回退 `content.js`。

---

## 一、已完成

| 项 | 结果 |
|---|---|
| CloudBase 插件（Claude Code） | 已从 CNB 源安装（GitHub 不可达）：`cloudbase@cloudbase-cloudbase-plugin`，含 32 个技能、命令、hooks 与 MCP |
| `@cloudbase/cli` | 已全局安装，`tcb --version` = 3.9.5 |
| 部署脚本 | [deploy_cloudbase.ps1](tools/deploy_cloudbase.ps1) / [deploy_cloudbase.sh](tools/deploy_cloudbase.sh)：构建 + 排除 `.git` 暂存 + 发布 + 列出远端文件 |
| 登录态 | 已登录（`tcb login --flow web`，国内站） |
| 环境 | `inquisitive-primate-d1b3efa9a374`（体验版，ap-shanghai，Active） |
| 访问地址 | https://inquisitive-primate-d1b3efa9a374-1307997385.tcloudbaseapp.com/kb-site/ |
| 发布路径 | `/kb-site/`（与旧版部署保持一致；根目录有 CloudBase 自带的 `__auth/`、`cloud-admin/`，不占用） |
| 后端函数 | `kb-api`（Event Function，Nodejs24.11，20s），通过「HTTP 访问服务」暴露 `/api` |
| 后端地址 | https://inquisitive-primate-d1b3efa9a374-1307997385.ap-shanghai.app.tcloudbase.com/api |
| 数据库 | CloudBase PostgreSQL：`kb_progress`（阅读进度）、`kb_comments`（评论），RLS 开启，仅 API Key（service_role）可访问 |
| 前端配置 | `site/assets/api-config.js` 里的 `window.KB_API_BASE`；localhost 开发仍优先同源 API |

> 插件自带的 MCP 工具通常要下次会话才可见；本次用 CLI 完成接入，重启 Claude Code 后可直接用 MCP 操作数据库 / 函数 / 托管。

## 二、登录与环境（已完成）

国内站（`cloud.tencent.com`）默认即可；国际站需加 `--intl true` 或 `TCB_IS_INTL=true`。

```powershell
tcb login
tcb env list
```

- 没有腾讯云账号、只有环境级 API Key：`tcb login --cloudbase-api-key <key> -e <envId>`（密钥自己粘贴，不要写进仓库）。
- 已有图形界面：`tcb login --flow web`，授权页可选「使用 API Key 登录」。

拿到环境 ID 后可以设为默认：

```powershell
tcb env use <envId>
```

## 三、部署静态站点

```powershell
# 方式一：一条命令（构建 → 部署后端 kb-api → 发布静态站）
powershell -ExecutionPolicy Bypass -File docs/yondata-kb/tools/deploy_cloudbase.ps1 -EnvId inquisitive-primate-d1b3efa9a374

# 方式二：手动
python docs/yondata-kb/tools/build_kb.py
python docs/yondata-kb/tools/deploy_cloudbase_api.py     # 后端：content.json + 云函数 + /api
python docs/yondata-kb/tools/build_site_dist.py
tcb hosting deploy .runtime/cloudbase-deploy /kb-site/ -e inquisitive-primate-d1b3efa9a374
```

> 注意：当前 CLI（3.9.5）在 Windows 上 `--verify` / `--safe` 会误报所有文件 missing 并回滚，脚本已不使用它们，改为发布后 `tcb hosting list /kb-site/` 检查。
> 旧版残留的 `ai.js / agent.js / app.js` 已从远端删除。

发布后到 CloudBase 控制台「静态网站托管」查看默认域名（也可绑定自定义域名）。

前端如何选择数据源：

- 本地 localhost 开发：优先同源 `/api`（`wiki_server.py`），失败再回退；
- CloudBase / GitHub Pages / file://：读取 `assets/api-config.js` 的 `KB_API_BASE` 调云端 `/api`；
- 云端 API 不可用（未部署、被墙、CORS 失败）：自动回退 `content.js`，评论与进度存 `localStorage`；
- 所有资源相对路径，`/<repo>/` 子路径也能跑。

## 四、架构与后续演进

```mermaid
flowchart LR
  A[Markdown docs/*] --> B[build_kb.py]
  B --> C[content.js]
  C --> D[build_site_dist.py]
  C --> E[deploy_cloudbase_api.py]
  D --> F[CloudBase 静态托管 /kb-site/]
  E --> G[kb-api 云函数 /api]
  G --> H[(CloudBase PostgreSQL)]
  F --> I[浏览器]
  I -->|同源 /api| J[本地 wiki_server.py + SQLite]
  I -->|静态托管时| G
  I -.云 API 不可用.-> C
```

可选演进（按需要做，不是本次必须）：

1. **自定义域名 + 缓存策略**：`content.js`、`index.html` 用不缓存，`assets/` 长缓存；
2. ~~评论 / 阅读进度上云~~：已完成——`kb-api` 云函数 + PostgreSQL；多设备同步已生效；
3. **CI 发布**：GitHub Actions / CNB 流水线构建 `dist` 后调用 `tcb hosting deploy`（用环境级 API Key 做 Secrets）；
4. **全文检索上云**：把检索索引放进云函数或数据库，替代前端本地搜索。

## 四之二、联调中踩到的两个坑

1. **`KB_STATIC` 锁死静态模式**：早期为静态托管在 `dist/index.html` 注入了 `window.KB_STATIC = true`，导致有后端时前端也不请求 `/api`。已移除注入；现在统一以「能否请求到 `/api/site`」判断。
2. **云函数冷启动超时**：首屏 `/api/site` 原来只等 2 秒，冷启动时直接失败并回退静态模式。已改为 8 秒 + 重试一次。

浏览器侧验证（用本地 HTTPS 映射线上域名，模拟真实 Origin）：API 模式加载 87 篇文档；`PUT /api/progress`、评论新增 / 标记 / 删除均返回 200/201，CORS 预检与响应头正常。

## 五、安全与边界

- 不把 SecretId / SecretKey / API Key 写进仓库或站点；登录态保存在 `~/.config/.cloudbase/auth.json`。
- 静态站只暴露已发布的 HTML/JS/CSS 与文档内容，不包含 `.runtime/`、评论数据库与任何密钥。
- 首次部署建议带 `--safe --verify`；批量清理远端文件时再考虑 `--prune`（会删除不在本次发布中的远端文件）。
