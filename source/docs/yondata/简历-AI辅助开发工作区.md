# 简历素材：AI 辅助开发工程化落地（DI Workspace）

> 本文分两部分：前半部分是工作内容的完整拆解（面试自述、述职、简历扩写都能用）；
> 后半部分直接给出建议写进简历的条目、按岗位方向的取舍，以及每条数字的出处。
> 所有数字均已在工程内核对，见文末「事实核验表」。

---

## 一、项目一句话定位

面向用友企业数智平台（DI，涵盖数据工场、智能分析、数据治理、数智应用与计算底座），
设计并实现了一套 **AI 原生研发工作区（DI Workspace）**：把 16 个独立微服务/前端仓库、
615 篇领域与代码知识、16 个可执行技能包、4 条业务流水线和一套权限/证据边界装配在一起，
让 AI 能在真实企业上下文里完成开发、排障、需求分析和慢 SQL 治理四类任务。

它解决的核心矛盾是：

> 企业研发的现实是多仓、多系统、强权限、强上下文；
> 而 AI 辅助开发的前提是上下文完整、工具可用、边界清晰。
> 两者之间缺一层工程化的桥——DI Workspace 就是这层桥。

---

## 二、工作内容详细拆解

### 1. 控制面与多仓装配（架构设计与核心实现）

**做了什么**

- 设计「控制面 / 数据面分离」的工作区模型：顶层仓库只保存期望布局（`workspace.json`）、
  canonical 知识和装配逻辑；`repos/`、`components/` 下每个目录都是独立 Git 仓库，
  各自提交、各自发布，顶层不跟踪它们的历史。
- 实现 `bootstrap.py`（2,833 行）作为控制面执行器，提供 `doctor → plan → init`
  三段式生命周期：`plan` 只读预演、`init` 幂等装配、`doctor` 分级体检（含远程 Git 权限预检）。
- 设计 Profile（角色）模型：研发、排障、慢 SQL、产品、技术全栈、架构师六类角色，
  各自只装配需要的组件和仓库子集，共 13 个 profile（含 template 变体）。
- 设计组件来源变体：`template`（本地种子新建）、`git`（clone 团队组件仓）、
  `path`（链接已有 checkout），来源由 manifest 显式声明，Git 失败绝不静默降级到 template。
- 实现目录挂载而非复制：Windows 用 Junction、Linux/macOS 用相对 symlink，
  组件内 `knowledge/`、`repos/`、技能目录都指向顶层；`link_policy` 规定
  「普通目录存在即失败、禁止 copy fallback」，保证幂等且不覆盖用户资产。
- 实现组件模板的单向提升：`template check/refresh` 只从干净 checkout 的当前 commit
  读取 Git 跟踪文件，拒绝 symlink、submodule、task、case、缓存等运行状态进入模板。

**关键取舍（面试可展开）**

- 不用 monorepo：权限隔离、独立发布节奏、仓库体量都不允许；
- 不用 submodule：版本锁死、切分支痛苦、CI 易漏初始化；
- 用「清单 + 装配」替代物理嵌套，需要可复现时在 `.runtime/bindings.json`
  记录 resolved commit，而不是提前引入 lock 文件；
- 装配工具最危险的失败不是「没装上」，而是「覆盖了用户已有的东西」，所以宁可阻断。

### 2. Canonical 知识工程（上下文资产化）

**做了什么**

- 建立三层知识体系：`domains/`（业务对象、场景、生命周期、规则，108 篇）、
  `codebase/`（稳定实现 owner、库表映射、交接事实，482 篇，含 30+ 库表专题
  和集中路由表）、`sources/`（可长期引用的原文摘录，24 篇），共 615 篇。
- 明确「canonical 与 generated 分离」：`indexes/` 是脚本生成的导航，不是事实来源，
  可随时重建，默认不提交。
- 设计受控知识写入流程（`di-update-knowledge`）：一条事实一个归属页；
  代码与业务文档冲突时先写入 `uncertainties.md` 等产品裁定，不直接改结论；
  证据分级（Lead / Observed / Confirmed），未确认内容不能写成稳定结论；
  改完必须重建索引并做一致性校验；提交范围最小化，禁止 `git add .`。
- 这套规则针对的是 AI 时代最典型的知识病：模型很擅长生成「看起来对」的内容，
  也很擅长把错误固化下来——所以写入必须比读取严格得多。

### 3. 技能工程（SOP as Code）

**做了什么**

- 把「老员工脑子里怎么做这件事」沉淀成 16 个技能包，每个技能不是一段提示词，
  而是 `SKILL.md + scripts + rules + workflows + references + tests` 的可执行 SOP：
  有入口、有阶段、有脚本、有红线、有回归测试，可版本化、可评审、可回归。
- 技能覆盖三类：
  - 业务流水线技能：development、problem-analysis、product-analysis、sql-tuning；
  - 外部系统技能：GitLab、Jira、YMC、YWB、JumpServer、PM、PEM；
  - 基础能力技能：bootstrap、knowledge、update-knowledge、codegraph、
    analysis-object、business-analysis、product-planning、grill-me。
- 技能体量差异真实反映复杂度：慢 SQL 技能 104 个文件，PM 技能 88 个，
  YMC 31 个，Jira 22 个。
- 技能通过挂载被各组件共享，组件自己的 Git 不复制这些内容，避免分叉与腐化。

### 4. 四类业务流水线（端到端闭环）

**（1）development：任务驱动 + Worktree 隔离**

- Trellis 管理任务生命周期（PRD、research、design、implement、check）；
- 源码物理上在顶层 `repos/<repo>`，组件内是挂载入口，禁止在母仓裸改；
- `plan` 固定关联仓库和目标 commit，`activate` 创建隔离 worktree，
  `check` 通过后才能 `finish`，评审合并后显式清理；
- 接收排障交接单时走「免研红线」：根因已裁定，只读 `code_anchors`
  列出的文件和方法，禁止全仓重复调研。

**（2）problem-analysis：案例制 + 证据边界**

- 不是一问一答，而是建档：`case.md` 记录过程，`raw/` 保存原始证据；
- 运行态日志、工单描述、知识库、代码各自保留证据范围，不能互相替代；
- 目标 commit 只能证明该 commit 的代码行为，没有部署证据不能断言线上；
- 结案需要明确指令，状态流转不由「结案」倒推。

**（3）product-analysis：四阶段 + 零代码污染**

- 业务全景与分期 → 领域对象与概念 → 场景推演与状态机 → 特性拆解与研发交底；
- 对产品经理严格使用业务语言（说「同租户下不允许同名资产」，
  而不是「唯一索引冲突」）；
- 三条追问红线：现状不等于意图、逆向流转必闭环、老资产兼容必核实；
- `grill-me` 技能做方案压力测试，专挑盲区。

**（4）sql-tuning：状态机 + 等价性验证（工程化程度最高）**

- Stage 1 取证：Jira 工单 → YMC BPR 报告/SLS 日志 → 确认真实租户（阻断占位租户）
  → YWB 解析物理分库 → JumpServer 签发只读临时连接；三者未唯一确立前不执行任何 SQL。
- Stage 2 模型解析：查报表/语义模型，解码 Base64 脚本，剥离 FreeMarker 动态条件，
  保留可编辑 SQL。
- Stage 3 验证：`baseline` 采集耗时与 EXPLAIN JSON → 识别热点 → 改写 →
  `compare` 做「行数一致 + 无序 Digest 一致 + 性能提升」三重校验，
  并有 60 秒强制超时熔断。
- Stage 4 结案：生成 briefing 与 manifest，合规归档。
- 核心主张：性能优化不能靠「看起来更快」，必须有等价性证明；
  无序 Digest 比对就是证明——结果集顺序无关、内容必须完全一致。

### 5. 外部系统集成与凭据安全

**做了什么**

- 按 Level 0–4 依赖拓扑接入企业系统：
  - Level 0 GitLab Token（同时用于拉预编译 CodeGraph 包、下载浏览器运行时、MR 协同）；
  - Level 1 运行时引擎（agent-browser-cli + 浏览器扩展桥）；
  - Level 2 业务系统凭据（Jira/YMC/YWB 走浏览器 Cookie 继承，PM/JumpServer 走独立 AK/SK）；
  - Level 3 Session Keeper 会话保活（MCP）；
  - Level 4 AI 客户端 MCP 宿主。
- 安全存储：凭据集中在 `~/.yyds/`，Windows 用 DPAPI 加密敏感字段 + NTFS ACL
  禁止继承，macOS 用钥匙串，代码库中永远没有明文凭据。
- 条件挂载：只有凭据就绪时才把外部系统技能挂载进组件；没配置就看不到该技能，
  从物理层面消灭「AI 以为能用、一调就报错」的能力幻觉。
- 写操作治理：外部系统默认只读，PM/Jira/YMC 等写操作必须单独授权。

### 6. CodeGraph 代码智能

- 跨仓 AST 图谱提供符号定位、调用链、影响面分析，解决「看不到别的仓库」的痛点；
- 图谱可分发：直接拉预编译包，没有某仓库的 GitLab 权限也能做全局检索；
- 明确边界：图谱是导航不是真相，版本行为必须回到目标 ref 验证，
  防止 AI 把「图谱里的实现」当成「线上部署的行为」。

### 7. 质量保障与可观测

- 110 项 pytest 回归，覆盖控制面、技能配置、门户、浏览器装配、代码智能脚本；
- 三级验证：秒级（索引一致性 + doctor）、控制面级（默认 pytest，约 40 秒）、
  全量（含组件模板生命周期，约 3.5 分钟，pytest-xdist 并行）；
- 本地只读门户（`run_portal.py`，纯标准库、零 npm 依赖、断网可用、防路径穿越），
  统一浏览 Trellis 任务、排障案例、PRD、慢 SQL 案例与知识库；
- `doctor` 作为统一体检入口，失败即阻断。

### 8. 人机协作治理（责任边界）

- AI 负责：广度检索、方案枚举、执行、取证、文档生成、机械性重构；
- 人负责：需求判断、方案取舍、外部写操作授权、最终验收、责任承担；
- 提交约定：AI 参与时写 `Co-Authored-By`，让 AI 贡献可追溯、可统计；
- 明确「端到端无人值守不是目标」：方案确认、外部写操作、结案封存必须有人拍板，
  这是责任设计，不是能力缺失。

---

## 三、可量化事实清单

| 事实 | 数字 | 出处 |
|---|---|---|
| 纳管的独立仓库 | 16 个微服务/前端仓库 | `workspace.json` → `repositories` |
| 业务组件 | 4 个（development / problem-analysis / sql-tuning / product-analysis） | `workspace.json` → `components` |
| 角色 Profile | 13 个（6 类角色 + template 变体） | `workspace.json` → `profiles` |
| 控制面执行器 | `bootstrap.py` 2,833 行 | `wc -l` |
| 控制面 + 工具链 Python | 6,809 行 | `bootstrap.py` + `quickstart.py` + `tools/` |
| Canonical 知识 | 615 篇（领域 108 / 代码库 482 / 来源 24） | `knowledge/` 文件计数 |
| 技能包 | 16 个 | `skills/` 目录计数 |
| 技能包最大体量 | 慢 SQL 104 文件、PM 88 文件 | `find` 计数 |
| 回归测试 | 110 项 pytest | `grep "def test_"` |
| 验证分级 | 秒级 / ~40 秒 / ~3.5 分钟 | 工程文档与实测口径 |
| 仓库纳管 | 16 个仓库 | `repos/` 目录 |
| SQL 验证保护 | 60 秒强制超时熔断 | `di-sql-tuning` 技能 |
| 外部系统接入 | 6 类（GitLab/Jira/YMC/YWB/JumpServer/PM） | `skills/` |

> 注：README 门户示例中提到「34 个慢 SQL 案例」，本机 `components/sql-tuning/cases`
> 当前为空，未作为简历数字使用。若你本地另有案例库且能举证，再加入。

---

## 四、简历写法（建议）

### 4.1 推荐的主项目条目（标准版，约 5 条）

**AI 原生研发工作区（DI Workspace）｜ 主导设计与实现 ｜ 2026.08 – 至今**

> 面向用友企业数智平台（16 个独立微服务/前端仓库、4 类研发角色），
> 设计并实现 AI 辅助开发的工程化控制面，支撑开发、排障、需求分析、慢 SQL 治理四类端到端任务。

- **控制面与多仓装配**：设计「控制面/数据面分离」架构，以声明式 `workspace.json`
  管理仓库拓扑、组件来源与角色 Profile；实现 `bootstrap.py`（2,833 行）的
  `plan/init/doctor` 三段式生命周期，初始化幂等、失败即阻断、来源显式声明且不静默降级，
  支持新人按角色一条命令完成最小装配。
- **知识工程**：构建 615 篇 canonical 知识（领域 108 / 代码库 482 / 来源 24），
  设计「一事实一归属页 + 证据分级 + 索引重建」的受控写入流程，
  解决 AI 生成内容污染唯一事实源的问题。
- **技能工程（SOP as Code）**：将四类工作流沉淀为 16 个可执行技能包
  （`SKILL.md + scripts + rules + workflows + tests`），可版本化、可评审、可回归；
  其中慢 SQL 治理实现「工单取证 → 真实租户核验 → 基线采集 → 等价改写 →
  无序 Digest 一致性比对 → 合规结案」状态机，内置 60 秒超时熔断。
- **安全与边界**：按 Level 0–4 依赖拓扑接入 GitLab/Jira/YMC/YWB/JumpServer 等企业系统，
  默认只读、写操作单独授权；凭据集中存储（Windows DPAPI + NTFS ACL）；
  未配置凭据的技能不建立挂载，从物理层面消除 AI「能力幻觉」。
- **质量保障**：110 项 pytest 回归 + 三级验证（秒级体检 / ~40 秒控制面 /
  ~3.5 分钟全量并行），配套纯标准库本地只读门户，统一浏览任务、案例、PRD 与知识库。

### 4.2 精简版（3–4 条，适合一页简历空间紧张时）

**AI 原生研发工作区（DI Workspace）｜ 主导设计与实现 ｜ 2026.08 – 至今**

- 设计并实现 AI 辅助开发控制面：声明式清单管理 16 个独立仓库、4 个业务组件、
  13 个角色 Profile，`plan/init/doctor` 生命周期幂等、可预演、失败即阻断。
- 构建 615 篇 canonical 知识与 16 个可执行技能包，把开发、排障、需求、慢 SQL
  四类工作流变成带脚本、规则和测试的 SOP，而非一次性提示词。
- 慢 SQL 治理闭环引入「基线采集 + 无序 Digest 等价性比对 + 60 秒熔断」，
  让性能优化从经验判断变成可证明的一致性与性能双重验证。
- 建立外部系统 Level 0–4 凭据拓扑与条件挂载机制，默认只读、写操作授权，
  凭据 DPAPI/NTFS ACL 加密隔离，代码库零明文。

### 4.3 按目标岗位的侧重点

**① AI 应用 / Agent 平台 / AI 研发效能岗（匹配度最高）**

主推：技能工程、上下文工程、MCP 集成、证据分级、人机责任边界。
建议首条就写「16 个可执行技能包 + 615 篇知识 + 证据闭环」，
因为这类岗位最看重「AI 从 Demo 到可靠工程协作者」的落地能力。

**② 研发效能 / DevOps / 平台工程岗**

主推：Profile 最小装配、多仓治理、worktree 隔离、模板单向刷新、三级质量门禁。
把「新人从半天到一天的环境准备缩短为一条命令」作为价值锚点
（面试时给对比，不夸大数字）。

**③ 架构师 / 技术管理岗**

主推：控制面/数据面分离、monorepo vs submodule 的取舍、权限与责任边界、
「为什么不做自动 fallback」「为什么知识库不让 AI 自由写」这类设计决策。
数量数字放次要位置。

**④ 数据平台 / DBA / 性能工程岗**

主推：慢 SQL 状态机与等价性验证（真实租户核验、物理分库解析、
EXPLAIN 热点识别、无序 Digest 比对、超时熔断）。
这条线是四条流水线里工程化程度最高、最容易验证的，适合作为技术深度的证据。

### 4.4 关键词 / 技能标签（简历技能的补充）

AI 辅助开发、Agent 工程化、上下文工程、SOP as Code、MCP、多仓架构、
控制面设计、知识工程、RAG 式知识检索、证据分级、Python、pytest、
Git Worktree、CodeGraph/AST、GitLab CI、Jira/YMC/YWB/JumpServer 集成、
凭据安全（DPAPI/NTFS ACL/Keychain）、慢 SQL 优化、EXPLAIN 分析、Digest 一致性校验。

### 4.5 不建议直接写进简历的内容

| 内容 | 原因 |
|---|---|
| 615 篇的完整目录结构（108/482/24 可保留） | 细节过多，占篇幅，面试再展开 |
| 「L4/L5 成熟度」 | 自评模型，简历上显得空泛，适合面试口述 |
| 「34 个慢 SQL 案例」 | 本机未验证，除非你能举证 |
| 具体内部系统账号、租户、TraceId 等 | 敏感信息，且与岗位能力无关 |
| `os.path.lexists`、`_robust_rename` 等实现细节 | 面试加分，简历噪声 |
| 「让 AI 无人值守完成开发」 | 与事实不符，也违背你自己的责任边界设计 |

### 4.6 英文版（可选，投外企/英文简历时用）

**AI-Native Development Workspace (DI Workspace) — Lead Designer & Implementer**

- Designed and built the control plane for AI-assisted development across 16 independent
  microservice/frontend repositories, 4 role-based workflow components, and 13 profiles,
  with an idempotent, plan-first, fail-fast bootstrap lifecycle (2,833 LOC).
- Authored 615 canonical knowledge documents and 16 executable skill packages
  (SKILL.md + scripts + rules + workflows + tests), turning development, incident analysis,
  product discovery, and slow-SQL remediation into testable SOPs instead of ad-hoc prompts.
- Implemented a state-machine slow-SQL workflow with baseline capture, unordered-digest
  equivalence verification, and a 60-second timeout circuit breaker, making performance
  tuning provable rather than anecdotal.
- Built a Level 0–4 credential topology with conditional skill mounting, read-only-by-default
  integrations, and DPAPI/NTFS ACL credential isolation; zero plaintext secrets in the repo.
- Established 110 pytest regressions and three-tier verification (seconds / ~40s / ~3.5min).

---

## 五、面试口径提示（数字怎么防守）

- **「16 个仓库」**：是纳管范围，不是全部由你开发。表述用「面向/纳管」，不要说「负责 16 个仓库」。
- **「615 篇知识」**：是工作区内的 canonical 知识规模，其中部分由团队沉淀、
  部分由你整理与维护。被追问时说明「我负责的是知识体系、写入规则和索引机制」。
- **「2,833 行」**：`bootstrap.py` 单文件行数，加了注释和空行，面试时可直接说
  「约 2800 行」。
- **「110 项测试」**：是测试函数数量，不是用例执行次数；说「110 项 pytest 回归」是准确的。
- **「四类流水线」**：development、problem-analysis、product-analysis、sql-tuning，
  每条都能指出对应的组件目录和技能包，不怕追问。
- **效果类表述**：优先给「机制 + 对比」，例如「装配从人工逐仓配置变成按角色一条命令」，
  避免「效率提升 80%」这类无基线的数字。

---

## 附：事实核验表（自用，不放进简历）

| 断言 | 核验命令 |
|---|---|
| 16 个仓库 | `python -c "import json;print(len(json.load(open('workspace.json'))['repositories']))"` |
| 4 个组件 / 13 个 profile | 同上，读 `components` / `profiles` |
| bootstrap 2,833 行 | `wc -l bootstrap.py` |
| 615 篇知识 | `find knowledge -name "*.md" \| wc -l` |
| 108 / 482 / 24 | 分别对 `knowledge/domains`、`codebase`、`sources` 计数 |
| 16 个技能包 | `ls -d skills/*/ \| wc -l` |
| 110 项测试 | `grep -rE "^\s*def test_" tests/*.py \| wc -l` |
| 仓库纳管范围 | `repos/` 16 个目录 |
