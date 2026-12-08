# 17 · 私有阅读 — CloudBase Auth 登录访问付费专栏

> **状态**：已上线（2026-12-02）
> **范围**：把知识星球里的 7 个语雀付费专栏（252 篇）做成"登录后才能看"的私有阅读页
> **一句话**：正文只存在数据库和鉴权接口后面，公开静态站里没有；CloudBase Auth 用户名密码登录，白名单外的账号一律读不到。

---

## 一、为什么这样做

原帖注明「勿传播，星球专属」。公开静态托管的任何文件都是公开可下载的，所以不能把正文放进 `content.js` 或 `dist`。正确边界是：

- **公开**：现有知识库站点、公开 API、`content.js`；
- **私有**：付费正文只通过需要登录的 `callFunction` 接口提供，接口内部再校验账号白名单；
- 前端只放一个不含正文的登录/阅读壳 `private.html`。

## 二、架构

```mermaid
flowchart LR
  A[浏览器 private.html] -->|用户名密码| B[CloudBase Auth]
  B -->|session| A
  A -->|callFunction: privateBooks/privateDoc| C[kb-api 云函数]
  C -->|auth.getUserInfo 校验 uid| D{ALLOWED_UIDS}
  D -->|允许| E[(PostgreSQL kb_private_books / kb_private_docs)]
  D -->|拒绝| F[403 forbidden]
  C -->|公开 HTTP /api| G[公开站点]
```

## 三、数据与接口

**表**（迁移 `cloudbase/migrations/*_init_private_docs.sql`）：

| 表 | 字段 |
|---|---|
| `kb_private_books` | `id`、`name`、`sort` |
| `kb_private_docs` | `slug`、`book_id`、`title`、`body`、`sort`、`updated_at` |

两表都开启 RLS 且不建策略，只有服务端 API Key（service_role）可读写。

**云函数动作**（`callFunction`，非 HTTP）：

| action | 作用 |
|---|---|
| `privateBooks` | 返回 7 个专栏及各自篇目目录 |
| `privateDoc` | 按 slug 返回正文 Markdown |
| `privateSearch` | 标题 + 正文模糊搜索，返回匹配片段 |

鉴权逻辑：`app.auth().getUserInfo().uid` 必须在 `ALLOWED_UIDS` 环境变量（逗号分隔）里，否则返回 `{ok:false,code:403}`。变量为空时按拒绝处理（fail closed）。

## 四、前端

| 文件 | 说明 |
|---|---|
| `site/private.html` | 与主站一致的界面：顶栏（品牌/搜索/主题/账号）、二级「专栏」标签、私有首页（统计/继续阅读/专栏卡片）、左侧目录、正文、右侧本文目录、上下篇、阅读位置；移动端目录抽屉；`robots noindex`；公开首页有「私有阅读」入口 |
| `site/assets/private-app.js` | `@cloudbase/js-sdk` 打包产物（登录、会话、callFunction、渲染） |
| `site/assets/private-config.js` | env / region / publishable key / 函数名；publishable key 本就是浏览器端凭据 |
| `site/assets/private.css` | 私有阅读页样式；含 `[hidden]{display:none!important}`，避免布局类的 `display` 覆盖 `hidden` |

登录使用 `auth.signInWithPassword({ username, password })`，会话用 `auth.getSession()` 判断；退出调用 `auth.signOut()`。公开首页操作区有「私有阅读」入口，链接到 `private.html`。

## 五、部署与运维

```powershell
# 一条命令：构建公开站 + 部署 kb-api + 发布 private.html
powershell -ExecutionPolicy Bypass -File docs/yondata-kb/tools/deploy_cloudbase.ps1 -EnvId inquisitive-primate-d1b3efa9a374
```

- 白名单：`.runtime/private-uid.txt`（部署脚本读取后注入 `ALLOWED_UIDS`），或用环境变量 `KB_ALLOWED_UIDS`；
- 账号：CloudBase 用户名密码账号 `kb-private`，登录信息只在本机 `.runtime/private-login.txt` / `.runtime/private-password.txt`，不进仓库；
- 修改密码：`tcb user update <uid> --password <新密码>`，然后重新部署无影响（账号体系在云端）；
- 新增账号：`tcb user create <name> --password <pw>` + 把 uid 加进白名单并重新部署。

## 六、验证结果（2026-12-02）

- 未登录调用 `privateBooks`：`{ok:false,code:403,error:"forbidden"}`；
- 白名单账号登录：7 个专栏、252 篇目录正常，正文可读（示例文档渲染 4,150 字）；登录后登录框 `display:none`、阅读区显示；
- 与主站同一套三栏布局（280 / 1fr / 220）、二级专栏标签、私有首页、顶栏全文搜索、主题切换、本文目录与上下篇均可用；正文不重复一级标题；
- 非白名单账号登录成功但接口拒绝，页面提示"当前账号不在私有白名单内"；
- `dist/content.js` 中不含任何私有 slug/标题，公开首页没有 `private.html` 链接；
- `private.html` 带 `noindex,nofollow`；静态资源 URL 带版本号（`?v=`），避免旧 CSS/JS 缓存造成样式错乱。

## 六之二、图片处理

- 正文图片全部带 `referrerpolicy="no-referrer"`：语雀 CDN、JavaGuide OSS、CSDN、极客时间等图床有防盗链，带本站 Referer 会返回 403；
- 抽样验证：公开文档 12/12、私有文档 3/3 图片加载成功；
- 约 163 张图片源站已失效（如 `guide-blog-images.oss-cn-shenzhen.aliyuncs.com` 整组 403、`www.javadoop.com` 返回 HTML），无法恢复；私有页会把它们替换为「图片源已失效 · 查看原链接」的占位，不再显示破图。

## 七、边界

- 这是**单账号私有访问**，不要把地址和密码发给别人；账号泄露等于内容泄露；
- 正文图片仍为语雀/小专栏 CDN 在线地址；
- 语雀专栏内容版权归原作者，仅限购买者本人学习使用。
