# YonData / DataMaster 简历与面试材料

> 本目录是「数据智能」方向求职准备的唯一入口：简历素材、面试文档、源码与接口分析、导学与面经。
> 文档均为中文命名；外部原始材料（需求文档、设计稿等）在 `现有文档/` 子目录。

## 目录结构

```
yondata/
├── README.md                          ← 本文件
├── 导航.md                             ← 文档导航页（建议从这开始）
├── 简历-*.md                           ← 简历素材
├── 面试-*.md                           ← 面试文档（经历详解 / 概念链路 / 问答）
├── 面试题库-*.md                        ← 按真实面试问题记录的题库（问题 / 考点 / 完整答案 / 代码出处 / 追问区）
├── 接口-*.md                           ← 源码与接口分析
├── 导学-YonData.md / 面经-YonData.md   ← 项目引导（导学 + 面经）
└── 现有文档/                           ← 原始材料（需求文档、原型、任务清单等）
```

## 站点与独立页

> 知识库按栏目组织：`docs/yondata`（本目录）、[`docs/data-engine`](../data-engine/README.md)（数据引擎）、[`docs/onlinecode`](../onlinecode/README.md)（在线编程）、[`docs/common-knowledge`](../common-knowledge/README.md)（常用知识点补充）、[`docs/algorithm`](../algorithm/总览-算法体系与刷题路线.md)（算法专栏）、[`docs/interview`](../interview)（应聘公司笔面）、[`docs/ai-notes`](../ai-notes/AI专栏-来源与许可.md)（AI 专栏，内容来自 JavaGuide，Apache-2.0）。

本目录的 Markdown 会编译成两样东西，都在 [`docs/yondata-kb/`](../yondata-kb/)：

- **知识库站点（参考 PandaWiki 重构）**：[site/index.html](../yondata-kb/site/index.html)，顶栏 + 项目导航 + 左侧目录树 + 正文 + 右侧本文目录 + 右下检索问答；首页有统计、「接着上次学」、项目卡片，另有一个控制台（`#/admin`，需要后端）；文档支持单篇分享（链接 / Markdown / 单文件 HTML / 打印）与批量勾选导出 ZIP；正文专业术语会自动标成带链接图标的跳转链接。前端数据优先走 `/api/*`，静态托管时回退 `content.js`。架构与验收见 [13-前台重构与后端服务-需求与设计.md](../yondata-kb/13-前台重构与后端服务-需求与设计.md)；
- **后端服务**：[tools/wiki_server.py](../yondata-kb/tools/wiki_server.py)，启动时读取 Markdown 建索引，提供文档 / 导航 / 检索 / 检索问答 / 阅读进度 / 评论 API，并用 SQLite（`.runtime/wiki.db`）保存状态；同端口托管站点；
- **内置 AI（已屏蔽）**：改写面板与「AI 助手」暂时从站点下线 —— 没有本地服务时它们只有离线规则，实际用处不大，所以入口和两个脚本都不再加载。正文右键改成打开评论。代码仍在 [site/assets/ai.js](../yondata-kb/site/assets/ai.js)、[site/assets/agent.js](../yondata-kb/site/assets/agent.js)，要恢复在 `index.html` 里加回 script 标签与对应 DOM。原设计见 [07](../yondata-kb/07-内置AI改写-需求与设计.md) / [08](../yondata-kb/08-本地服务与模型配置-需求与设计.md) / [09](../yondata-kb/09-内置Agent-需求与设计.md)；
- **文档评论**：文档页工具栏「评论」，或在正文里选中一段文字后**右键**直接打开右侧抽屉；可引用选中文字、标已解决、导出 Markdown。有后端时存 SQLite，静态托管时存本机浏览器。设计与验收见 [10-文档评论-需求与设计.md](../yondata-kb/10-文档评论-需求与设计.md)；
- **阅读位置**：每篇文档记住上次读到哪儿，下次打开自动回到该位置，并给出「回到顶部」提示；带锚点的链接以锚点为准。见 [11-阅读位置记录-需求与设计.md](../yondata-kb/11-阅读位置记录-需求与设计.md)；
- **思维导图与续学**：工具栏「导图」全屏打开本篇结构，首页「全书导图」看整库项目 → 分区 → 文档（读完打 ✓），可缩放拖动；首页「接着上次学」卡片给出读到多少、继续读与下一篇。见 [12-思维导图与续学-需求与设计.md](../yondata-kb/12-思维导图与续学-需求与设计.md)；
- **算法专栏**：`docs/algorithm` 下的 14 篇算法框架（数据结构 / 算法思想 / 高频题单），站点「算法专栏」标签进入；每篇统一「场景 → 模板 → 复杂度 → 变体 → 例题 → 易错 → 延伸专题」结构，高阶专题（字符串匹配、线段树、网络流、数位 DP 等）已补齐。见 [14-算法专栏-栏目与文档框架.md](../yondata-kb/14-算法专栏-栏目与文档框架.md)；
- **CloudBase 部署（含后端）**：站点已发布到 <https://inquisitive-primate-d1b3efa9a374-1307997385.tcloudbaseapp.com/kb-site/>；后端 `kb-api` 云函数 + PostgreSQL 提供 `/api`，评论与阅读进度可跨设备同步（前端连不上云端 API 时自动回退 `content.js` + localStorage）。一条命令重新部署：`deploy_cloudbase.ps1`。见 [15-CloudBase接入-部署与后续.md](../yondata-kb/15-CloudBase接入-部署与后续.md)；
- **AI 专栏**：`docs/ai-notes` 收录 JavaGuide「AI 应用开发知识体系」35 篇（Agent / LLM / RAG / 系统设计 / 面试题），图片已本地化；站点里保留 JavaGuide 署名与 Apache-2.0 许可说明。原始离线副本在 [`docs/javaguide-ai`](../javaguide-ai/README.md)；
- **私有阅读（登录访问）**：付费语雀专栏 252 篇只通过 CloudBase Auth 登录后的接口提供，公开站点与 `content.js` 不含正文；地址为站点的 `/private.html`，仅白名单账号可读。见 [17-私有阅读-CloudBase-Auth.md](../yondata-kb/17-私有阅读-CloudBase-Auth.md)；
- **精美独立页**：[standalone/面试题库-数据引擎.html](../yondata-kb/site/standalone/面试题库-数据引擎.html)，单文件、6 张图、可打印。

启动本地服务（新前端 + API + 站点托管）：

```bash
python docs/yondata-kb/tools/wiki_server.py
```

然后打开 `http://127.0.0.1:8766/`。不想起服务时，直接双击 `site/index.html` 或打开静态发布目录也能用：页面自动回退到 `content.js`，进度与评论存浏览器，控制台入口隐藏。旧的 `kb_server.py` 仍保留，仅在恢复内置 AI / 模型配置页时需要。

改完这里的任一 `.md` 后重跑构建（详见 [06-验收报告.md](../yondata-kb/06-验收报告.md) §6）：

```bash
python docs/yondata-kb/tools/build_kb.py
```

## 推荐阅读顺序

1. **简历阶段**：先看 `简历-YonData开发.md` 的「标准版/精简版」条目，确定简历口径；
2. **面试准备**：按 `面试-YonData工作总结.md` → `面试-数据智能经历.md` 建立主故事；
3. **深挖细节**：被追问到表/接口时，看 `DataMaster产品化详解.md` 与 `接口-DataAgent保存接口详解.md`；
4. **项目引导**：面试前一周看 `导学-YonData.md` + `面经-YonData.md`，按源码证据索引过一遍；
5. **面后复盘**：超聚变的面试复盘与易盛的笔试题已独立到 `docs/interview/`（站点标签「应聘公司笔面」）。复盘（详版）每题「原话 / 考点 / 标准答法 / 代码依据 / 追问链」，另含 10 个知识点扩充与二面预测 20 题；易盛两道路由与高并发场景题附参考作答，同类岗位可直接复用。

## 口径规则

- **编写口径**：按项目功能整体编写，不区分谁的提交；「负责/参与」是简历贡献的正常描述。主故事讲 DataMaster/YonData 完整 Agent 系统（重中之重），字段检索/血缘与 ChatBI 数据供给是支撑它的基础能力。
- **数字只用能举证的**：7 个仓库、143 个需求/缺陷单、165 个 YonData 后端文件、8 组 DataMaster 表、16 个技能 / 77 个 SKILL.md、50/50 校验、12 类诊断词条。
- **来源标注**：行业定义引用中国信通院《数据智能体研究报告（2026年）》；YonData 产品定义引用内部需求文档与知识库；搜不到的来源不编造，标「公开资料未找到直接定义（推断）」。
- **敏感信息**：现有文档/ 中的内部系统名、人员、租户、内网链接只用于个人准备，对外材料一律脱敏。
