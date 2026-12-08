# 简历素材：YonData 数据智能体平台研发

> 本文按项目**功能**整体编写，不区分「谁的提交」——面试时你讲的是这个项目做了什么。
> 前半部分是工作内容完整拆解（述职、面试自述、简历扩写都能用）；
> 后半部分是建议写进简历的条目、按岗位方向的取舍，以及每个功能对应的代码位置。
>
> **口径**：功能与代码是项目事实，面试可讲；简历上的贡献重点描述，通用知识发散随便讲。
> 每个功能点附代码位置，方便面试时指着代码展开。

---

## 一、项目定位与个人角色

### 一句话版本

**YonData 是面向企业自然语言问数的 AI 原生数据平台，经历了 ChatBI → DataAgent → DataMaster → YonData 的产品演进。
主线是参与把一次对话做成完整的 Agent 系统：会话、订阅、知识、分享等核心表与服务，支撑问数到订阅/分享的闭环；
基础是 ChatBI 阶段的语义模型字段血缘/溯源与数据供给能力（字段查询、多语、模型同步、权限过滤），
让 Agent 在正确权限下找到正确的模型、字段和数据源。**

### 项目背景

企业里「智能问数」真正难的不是调用大模型，而是三件事：

1. **找得到**：企业有大量语义模型、指标、看板，Agent 必须先准确定位到能用哪张表、哪个字段；
2. **用得对**：字段有权限、有场景限制、有多语言、有层级和指标类型，不能拿错也不能越权；
3. **可验证**：查询结果要能核对，问题要能定位，性能要能归因。

YonData 的产品形态覆盖：

- **语义模型**：数据模型、语义模型、字段、层级维度、指标、特征、多语言、权限；
- **数据智能体（DataAgent）**：设计、业务知识、技能、卡片、发布、运行态；
- **DataMaster（自研 YonData）**：会话式问数桌面端，含模型能力配置、分享、订阅、关注、自定义知识；
- **Skill 生态**：查询、分析构建、报表、可视化、数据源、语义模型、总结等技能，以及打包/发布流水线；
- **YonWork 融合**：YonData 产物在 YonWork 中加载运行，AI 原生导航菜单权限；
- **诊断与治理**：智能问数问题诊断、执行报告、多版本缺陷看板。

### 工作范围（按功能优先级 3 > 1 > 2）

| 方向 | 优先级 | 说明（功能 + 代码位置） |
|---|---|---|
| DataMaster / YonData 产品化（会话、订阅、知识、分享） | **1（重中之重）** | `chatbi/.../chat/yondata/`（165 文件），完整 Agent 系统闭环 |
| 语义模型字段检索、字段场景、字段层级/类别 | 2 | `SemanticFieldSearchServiceImpl`、`SceneType`、`FieldCategory` |
| ChatBI/DataAgent 字段与模型供给、场景权限 | 3 | `chatbi/handler/*`、`DataAgentScenarioPermissionHelper` |
| 特征/档案多选/虚拟表/查询引擎 | 辅助 | `iuap-data-engine` 特征链路 |
| Skill 规范、打包、市场发布 | 辅助 | `iuap-dp-skills`、`release_yondata_skills.py` |
| YonWork 融合、多版本缺陷治理 | 辅助 | 融合任务清单、缺陷看板 |

### 功能覆盖规模

- 产品演进：ChatBI → DataAgent → DataMaster → YonData 四阶段，代码可验证；
- **完整 Agent 系统（YonData）**：`chat/yondata/` 165 个 Java 文件、14 个包，覆盖会话、订阅、知识、分享、大模型/搜索、发布；
- **数据智能体（DataAgent）**：`chat/data/agent/` 257 个文件，45 个接口；
- **字段检索底座**：`ida_semantic_field_search` 检索表 + `SemanticFieldSearchServiceImpl` + `SceneType`（10 类）+ `FieldCategory`（3 类）；
- **字段血缘**：`fieldblood/`（`ModelFieldBloodFactory` + 6 个 handler）；
- **ChatBI 数据供给**：`chatbi/handler/*`（字段/模型/多语/同步）+ `DataAgentScenarioPermissionHelper`（场景权限）；
- **Skill 生态**：77 个 SKILL.md、16 个 YonData 技能、统一发布 15 个、50/50 校验；
- **诊断**：12 类诊断词条、`data-query-diagnostics` 技能。

---

## 二、工作内容详细拆解

### 1. 语义模型字段检索底座

**要解决的问题**

智能问数/Agent 的第一步不是生成 SQL，而是「找到正确的模型和字段」。如果每次都去解析完整的
语义模型 JSON，会带来三个问题：慢（模型大、字段多）、散（跨模型检索没有统一入口）、
不安全（可能召回无权限的模型）。所以需要一张「字段级检索表」作为元数据索引。

**做了什么**

- 设计并实现 `ida_semantic_field_search` 语义模型字段检索表：
  - 字段维度：字段名称、字段编码、字段别名、字段类型、数据类型、分析类型、描述；
  - 模型维度：模型 code、模型名称、来源表、微服务编码；
  - 多语言：`resource_id` + `field_name2~6`，支持繁中/英文及备用语种；
  - 扩展：`analysis_config` 保存字段分析属性，`field_layer` 区分语义层/非语义层字段；
  - 隔离：`ytenant_id` 租户隔离；复合索引覆盖
    `ytenant_id + model_code + analysis_type + model_name + field_name`。
- 实现字段检索服务 `SemanticFieldSearchServiceImpl`：
  - 语义模型保存/更新时同步写入检索表，删除时按模型清理；
  - 普通字段、层级维度、模型指标分别转换（`columnToFieldSearch`、`modelViewToFieldSearch`）；
  - 支持按模型、字段 code、表 id、租户批量查询；
  - 支持关键词模糊搜索、分页、仅当前租户、按分析类型过滤；
  - 查询前叠加数据权限与对象权限过滤，无权限模型不会被召回；
  - 使用 1000/批的分片 `IN` 查询，避免超长 SQL；
  - 提供字段扩展信息补全（`supplyFieldExtendInfo`）与层级维度补全。
- 设计字段层级与字段类别：
  - `field_layer`：0 = 语义层字段（可直接业务展示），1 = 非语义层字段
    （UNION 非主表字段、SQL 表 `dr=1` 字段等）；
  - `FieldCategory`：普通字段 / 层级维度 / 模型指标，避免不同类型字段混用。
- 性能优化：
  - 为关键词检索增加索引；
  - 将循环调用 DB/RPC 改为批量查询（`YYY-TASK-489027`）；
  - 修复 ChatBI 字段查询的 `limit` 条件与 `Arrays.asList` 规范问题；
  - 支持「仅查询当前租户」参数，减少跨租户扫描。

**产生的价值**

ChatBI/DataAgent 不再需要遍历完整语义模型，而是通过统一检索表按关键词、模型、字段类型
快速拿到候选字段；权限过滤和租户隔离在检索层完成，降低了越权和错配风险。

### 2. 字段场景与语义能力

**做了什么**

- 设计 `SceneType` 字段支持场景枚举，共 10 类：
  查询（QUERY）、过滤（FILTER）、分组（GROUP）、排序（SORT）、聚合（AGG）、
  表达式（EXP）、UNION、嵌套（NEST）、关联档案（ACHIEVE）、高级计算（ADVANCE）。
- 支持嵌套场景与父级字段继承：
  - 字段可以声明自己支持哪些子场景，父级字段的场景约束可以向下传递；
  - 特征组字段、指标字段、层级维度字段分别有不同场景限制；
  - 公式校验结果中会带出字段支持场景，避免设计态允许、运行态报错。
- 实现 `SceneTypeUtil` 工具类，统一做「字符串数组 → 场景集合」的转换与判断。
- 把场景能力接入：
  - 语义模型保存与字段检索；
  - 公式校验；
  - 仪表板、自由报表、分析卡片的字段选择；
  - DataAgent 场景权限配置（按 `SceneType.DATA_AGENT` 解析）。

**产生的价值**

字段「能不能用于过滤/分组/聚合」从隐式约定变成显式元数据，设计和运行态使用同一套规则，
减少了「设计器里能拖、执行时报错」的问题。

### 3. 特征（Feature）分析体系

**做了什么**

- 打通业务对象特征、特征组、档案特征、虚拟表特征在语义模型和查询引擎中的分析链路：
  - 业务对象上的普通字段、计算属性字段、档案字段；
  - 档案多选引用（多选档案默认查询 id 字段，展示时可选择编码或名称）；
  - 虚拟表/逻辑虚拟表特征；
  - 特征组懒加载（仪表板、自由报表按需加载特征项）。
- 特征精度：数值型特征支持按小数位精度分析展示，字段拷贝、接口返回均透传精度。
- 特征排序：由取特征组排序改为直接取物料模板排序，保证业务顺序一致。
- 多语言：
  - 特征支持行存多语；
  - 档案特征查询支持多语；
  - 翻译时优先当前租户，缺失时回退 0 租户；
  - 修正 `multilang` 函数属性名、注解名称重复等问题。
- 翻译与方言：
  - 补充翻译特征 SQL 时获取数据源真实方言；
  - 档案多选特征翻译走多库翻译；
  - 多选引用空字符串不翻译；
  - 后置翻译统一到列翻译逻辑。
- 查询正确性：
  - 修复 UNION 业务对象档案特征筛选报错（补充子表/UNION 表/主表 `fromTableId`）；
  - 修复特征组字段被错误转成 `Column<String>` 导致名称变化；
  - 修复档案特征关联档案表时主键固定为 `id` 的问题；
  - 处理 NULL、括号表达式、`dr` 条件、`refPropertyUri` 等边界。
- 特征限制：特征组字段不支持过滤；多选档案字段在特定场景屏蔽；未使用的多选引用字段置为废弃不查询。

**产生的价值**

特征是企业数据平台里最复杂的分析对象之一。这部分工作让特征从「只能看」变成
「可分析、可翻译、可多语、可跨库」，覆盖仪表板、自由报表和分析卡片多条产品线。

### 4. ChatBI / DataAgent 数据供给与权限

**做了什么**

- 为 ChatBI/DataAgent 提供字段查询接口：
  - 按字段编码或字段名称查询字段信息；
  - 支持多个 keyword 同时查询；
  - 支持仅查询当前租户；
  - 查询结果按数据权限和对象权限过滤；
  - 修复 `limit` 条件、优化查询、补充单测。
- 多语言接口：
  - 获取语义模型和字段的多语信息，支持返回所有语种；
  - 血缘图谱中的字段增加多语属性；
  - 业务对象表增加 `resId`，语义模型表支持多语存储；
  - 提供 RPC 接口返回语义模型名称/内容多语；
  - 租户数据对象迁移时带上租户多语内容。
- 模型同步与数据源：
  - 定义新 ChatBI 模型同步接口的数据传输对象；
  - 智能分析助理的数据来源增加翻译；
  - 字段血缘增加 `dataAgent` 参数；
  - 特征列表接口增加 `charTypeList`，按类型获取特征。
- DataAgent 场景权限：
  - 通过 `requestSource=DATA_AGENT` 标记智能体请求；
  - 解析语义模型的 `DATA_AGENT` 场景配置，支持 `CUSTOM` / `FOLLOW_REPORT` 两种权限模式；
  - 在引擎层合并权限配置，补充 `serviceCode`，不污染缓存。

**产生的价值**

Agent 在召回阶段拿到的是「有权限、可执行、可展示」的元数据，而不是全量模型；
多语言能力让同一套语义模型可以服务不同语种的用户；场景权限让智能体可以按场景
使用不同于报表的权限策略。

### 5. DataMaster（自研 YonData）产品研发

**产品形态**

DataMaster 是自研的 YonData 桌面端/会话式数据智能助理，支持：

- 会话与消息：多轮问数、消息明细、消息序号；
- 模型定义：DataMaster 根模型 JSON；
- 模型能力配置：大模型配置、联网搜索配置；
- 分享：分享码、分享状态、消息 id 列表、长短链接；
- 订阅与订阅消息：订阅配置、执行消息、已读状态；
- 用户关注：当前用户关注的数据对象；
- 自定义知识：上传知识文本、标题、类型、归属；
- 资源范围与开关：资源选择覆盖和功能开关。

**核心库表**

| 表组 | 物理表 |
|---|---|
| 模型定义 | `ida_data_master_agent` |
| 模型能力配置 | `ida_data_master_llm_config`、`ida_data_master_search_config` |
| 会话和消息 | `ida_data_master_conversation`、`ida_data_master_conversation_message` |
| 分享记录 | `ida_data_master_share` |
| 订阅和订阅消息 | `ida_data_master_subscription`、`ida_data_master_subscription_message` |
| 用户关注 | `ida_data_master_follow` |
| 自定义知识 | `ida_data_master_knowledge` |
| 资源范围和开关 | `ida_data_master_scope`、`ida_data_master_scope_config` |

**生命周期**

设计 → 保存 → 调试 → 发布 → 运行态使用；发布后形成发布关系，关联运行入口、
可见范围和启用状态；支持导入导出、复制、资源范围控制和订阅调度。


### 6. 数据智能体（DataAgent）构建与发布

**做了什么**

- 设计/保存/发布：`DataAgentController` 提供 `design`、`save`、`publish`、
  `publishInfo`、`convertToYonData`、`getFlowAttr` 等入口；
- 业务知识：
  - `ida_data_agent_business` 保存业务知识文本、RAG 目录路径、所属 agent；
  - 保存/复制/同步前清理 RAG，租户初始化时重建目录；
  - 支持系统租户同步与多语。
- 技能配置：
  - 技能组、技能项、技能项详情（`SKILL.md` 驱动文件 + 依赖文件）；
  - 支持目录型、驱动型、文件型技能项；
  - 提供技能 API（列表、详情、依赖文件、上传），供运行态 Agent 读取；
  - 技能项支持变量占位符（`var_placeholders`）。
- 同步状态：模型、字段、过滤器、RAG、知识的同步记录与状态；
- 卡片：`DataAgentCard` 及列、配置、元数据、结果；
- 发布关系：`ida_data_agent` + `ida_data_agent_service_rel`，关联数智员工/服务；
- 导入导出：`DataAgentImportExportService` 导出对象、业务知识、同步结果、技能组；
- 候选召回：模型候选、指标候选、看板候选、意图分类、关系校验、调用词查询。

**产生的价值**

DataAgent 从「一个提示词」变成「可配置、可同步、可发布、可运行」的产品对象；
业务知识、技能、卡片和发布关系都有明确的持久化边界和生命周期。

### 7. Skill 生态与发布工程

**规模**

- `iuap-dp-skills` 仓库共 **77 个 SKILL.md**，其中 `project/data-agent` **28 个**；
- DataMaster manifest 固定依赖 **16 个 YonData 技能**：
  信息图语法、分析构建、分析搜索、数据源管理、索引开发、数据质量、查询推荐、
  查询、关系模型、报表、数据标准、订阅、总结、可视化 ETL、可视化、iPaaS 智能流；
- 统一发布时排除 `iuap-ipaas-intelliflow`，实际发布 **15 个**；
- 版本从 `15.16.1` / `15.16.2` 推进到 `15.16.21`；
- 后端 `iuap-data-analytic-skills` 模块另有 8 个产品技能、862 个文件
  （分析构建 304、查询 285、报表 101、可视化 61、语义构建 55、数据源 32、搜索 13、总结 9）。

**规范与工具**

- BIP Skill 开发规范：目录结构、`SKILL.md` front matter、`metadata.yonbip.version`、
  `scripts/` 语言约束、错误返回结构；
- IUAP 技能目录标准：运行期/开发期目录归属、`references/` 与 `assets/` 判定、
  `config/` 边界、打包与发布；
- 统一打包器 `iuap-data-skill-packager`：
  - 校验 → 目录型打包 / `.skill` / `.zip` → 市场 `.tgz` → `publish-market`；
  - `skill-package.yaml` 声明 include/exclude、共享依赖、共享资源；
  - `project/_shared` 注入 `vendor/yonyou_shared/`，禁止技能自带 vendor 覆盖；
  - `--dry-run` 硬门禁、`--self-test` 隔离验证、Python 混淆；
  - 本地发布到 Codex/Claude/Cursor 等工具的项目或全局 skills 目录。
- YonData 统一发布脚本 `release_yondata_skills.py`：
  - `set-version` / `preflight` / `publish-market` 三阶段；
  - 固定 15 个技能的路径映射，断言版本而不是静默改写；
  - 顺序发布、逐个隔离安装验证、部分失败显式报告。

**规范整改**

- 全量扫描 50 个顶层技能，初始 24 个 dry-run 失败；
- 修复 13 个缺少版本号、4 个非法 front matter、6 个目录/name 问题、1 个非法
  `skill-package.yaml`；
- 结构提示从 29 条降到 13 条，致命项为 0；
- 消除两组全局重名，清理目录尾部 Unicode 控制字符、UTF-8 BOM、非法 `agent_created`；
- 统一 `reference/` → `references/`、`eval/` → `evals/`、`templates/` → `assets/templates/`；
- 最终 50/50 通过 dry-run。

**查询技能工程化（团队）**

- 把自然语言取数拆成确定性流程：
  `输入问题 → RouteDecision → MatchingEnvelope → DispatchPlan → ResultSegment → SummaryOutput`；
- 结果优先的候选探测：先汇总语义模型、指标库、看板候选，再串行探测，
  最多 3 个外层来源，首个非空成功即停；
- 支持显式模型名、指定智能体、多模型可执行方案、日期归一化、分页、偏移、
  同名指标覆盖、SQL Guard 与方言支持（Greenplum/KingbaseES 等）；
- 契约测试与验收计划，保证技能与宿主 Agent 的接口稳定。

### 8. 智能问数诊断与可观测

**技能侧：`data-query-diagnostics`**

- 面向 YonWork/OpenClaw 环境的智能问数排障，只读取证，不改业务数据；
- 定位日志：从脚本位置上溯 profile 根，列出技能接口日志、运行追踪、会话事件；
- 还原接口出入参：`http_capture.py` 从技能回放日志还原请求/响应，不解析脱敏的网关抓包；
- 结果核对：`sql_result_check.py` 比对执行结果与展示值，处理元/万元量纲、
  时间边界、过滤值未命中、`COUNT(DISTINCT)` 等高频根因；
- 性能归因：`trace_steps.py` 输出步骤级耗时，`report.py` 生成自包含 HTML 报告，
  含耗时甘特图、取数清单、元数据调用；
- 约束：不写死日志文件名/日期/会话 ID/绝对路径，找不到 run 时如实报错，不拿旧报告顶替。

**平台侧：执行报告/诊断框架**

- 12 类诊断词条：报表设计问题、报表复杂度、无法下沉原因、各阶段执行时间、熔断、
  执行错误、自定义字段、接口内容、SQL 解析错误、读取模型失败、性能分析、
  查询引擎执行 SQL；
- AOP + 注解记录、Disruptor 异步队列、Trace 树/SQL Trace、慢请求拦截器、
  YMC 日志监听、诊断事件分级；
- 报告生成控制：单节点并发 10、同客户端同时 1 份、30 分钟缓存、防盗链 URL。

### 9. YonWork/Data 融合与多版本治理

- 参与 YonWork/Data 融合任务清单：YonData 产物在 YonWork 中加载、执行步骤、
  多版本 YonWork 安装包管理；
- 参与 YonData AI 原生导航菜单权限设计（菜单、角色、可见范围）；
- 维护 YonData 缺陷看板，覆盖公有云 / V3R6 / V5 / V6 多版本；
- 典型修复：
  - 动态工厂维度字段表头展示父级名称（`BIP-BUG-00337580`）；
  - 过滤描述器写入来源标识 `filterSource`（`YYY-DMP-F-1742`，跨 common-core/engine）；
  - `DFDIMENSION` 动态维度补充 `displayName/displayCode` 宽表展示字段；
  - 联查字段 `colWidthSetting.hide` 固定为 false（`BIP-BUG-00277477`）；
  - 语义模型预览数据开关（`YYY-DMP-F-1179`）；
  - 数据源支持 KingbaseES V8R2（`YYY-DMP-F-453`）。

### 10. 工程规范与协作

- 多仓协同：`iuap-common-core`、`iuap-common-sdk`、`iuap-data-common`、
  `iuap-data-engine`、`iuap-data-analytic`、`ms-parent`、`engine-sql-parser`；
- 版本与 BOM 同步：`ms-parent` 统一升级 engine/query-engine/calc-engine 版本；
- 单测：围绕语义模型、字段检索、特征、数据源等模块补充单测，提升覆盖率；
- AI 贡献标记：参与 `Co-Authored-By` 规范，让 AI 参与的提交可追踪；
- 缺陷/需求单驱动：`IA-*`、`BIP-BUG-*`、`YYY-DMP-F-*`、`SJZTGG-*` 全链路闭环。

---

## 三、可量化成果

| 事实 | 数字 | 证据（代码位置） |
|---|---|---|
| 覆盖仓库 | 7 个 | common-core / common-sdk / data-common / data-engine / data-analytic / ms-parent / engine-sql-parser |
| 需求/缺陷单 | 143 个 | `IA-*`、`BIP-BUG-*`、`YYY-*`、`SJZTGG-*` 去重 |
| YonData 后端 | 165 个 Java 文件 | `chat/yondata/`（14 个包） |
| DataAgent 后端 | 257 个 Java 文件、45 接口 | `chat/data/agent/` |
| 字段检索表 | 1 张核心表 + 复合索引 | `ida_semantic_field_search` DDL |
| 字段场景 | 10 类 | `SceneType` |
| 字段类别 | 3 类 | `FieldCategory` |
| DataMaster 表组 | 8 组 | 库表知识 |
| DataAgent 表组 | 5 组 | 库表知识 |
| DataMaster 依赖技能 | 16 个（统一发布 15 个） | manifest / `release_yondata_skills.py` |
| 技能仓库规模 | 77 个 SKILL.md；data-agent 28 个 | `iuap-dp-skills` |
| 产品技能模块 | 8 个技能、862 个文件 | `iuap-data-analytic-skills` |
| 技能规范整改 | 24 个失败 → 50/50 通过 | `docs/iuap-skill-standards-handoff` |
| 诊断框架 | 12 类诊断词条 | `AnalyzeReportArticleCodeEnum` |

> 简历上建议只用功能规模数字：**7 个仓库 / 143 个需求缺陷单 / 16 个 YonData 技能 / 8 组 DataMaster 表**。其余留给面试展开。

---

## 四、简历写法（建议）

### 4.1 推荐主项目（标准版，6 条）

**YonData 数据智能体平台（用友 BIP 数据智能平台）｜ 后端研发 / 语义模型与 AI 数据供给 ｜ 2025.01 – 至今**

> 面向企业自然语言问数的 AI 原生数据平台，覆盖语义模型、数据智能体（DataAgent）、
> DataMaster 桌面端、Skill 生态与 YonWork 融合；负责让 Agent 在正确权限下找到正确的
> 模型、字段和数据源。

- **语义模型字段检索底座**：设计并实现 `ida_semantic_field_search` 字段检索表与服务，
  支持按字段名/编码/别名、模型、分析类型、数据类型组合检索及关键词模糊匹配；
  引入租户隔离、数据/对象权限过滤、字段层级（语义层/非语义层）与字段类别
  （普通/层级维度/模型指标），支撑 ChatBI/DataAgent 的模型与字段召回；
  通过复合索引、1000/批分片查询与 DB/RPC 循环调用优化保障大规模模型下的检索性能。
- **字段场景与语义一致性**：定义查询/过滤/分组/排序/聚合/表达式/UNION/嵌套/
  关联档案/高级计算 10 类字段场景及嵌套、父级继承规则，接入公式校验、
  语义模型保存与查询链路，保证「字段能不能用、用在哪」在设计态和运行态一致。
- **特征分析体系**：打通业务对象特征、特征组、档案多选引用、虚拟表特征在语义模型/
  查询引擎中的分析；完成特征精度、排序、懒加载、行存多语言、真实方言翻译、
  多库翻译与列级透传，覆盖仪表板、自由报表和分析卡片。
- **ChatBI/DataAgent 数据供给**：提供按字段编码/名称查询、批量多关键词检索、
  全语种多语、血缘字段多语、模型同步 DTO、数据源翻译等接口；按权限过滤候选模型
  并限制查询条数，保证 Agent 拿到「有权限、可执行、可展示」的元数据。
- **产品化与发布闭环**：参与 DataMaster/DataAgent 的会话消息、模型定义、
  LLM/联网搜索配置、分享、订阅、关注、自定义知识、资源范围与开关，
  以及设计/保存/发布、业务知识同步与 RAG、技能配置、卡片、导入导出和候选召回，
  形成配置 → 调试 → 发布 → 运行态闭环。
- **Skill 生态与工程化**：参与 16 个 YonData 技能（查询、分析构建、报表、可视化、
  数据源、语义模型、总结等）的规范与发布；落地 BIP/IUAP 规范校验、目录结构归一、
  共享依赖注入与打包/市场发布流水线，支持 15 个技能统一版本发布与市场安装验证，
  存量校验从 24 个失败修复到 50/50 通过。

### 4.2 精简版（4 条，适合一页简历）

**YonData 数据智能体平台 ｜ 后端研发 ｜ 2025.01 – 至今**

- 设计语义模型字段检索底座（`ida_semantic_field_search`）：支持按字段名/编码/别名、
  模型、分析类型组合检索与关键词模糊匹配，叠加租户隔离、数据/对象权限过滤、
  字段层级与字段类别，为 ChatBI/DataAgent 提供统一的模型与字段召回入口。
- 设计 10 类字段场景与嵌套/父级继承规则，打通业务对象特征、特征组、档案多选、
  虚拟表特征在语义模型与查询引擎中的分析，覆盖精度、排序、懒加载、多语言与多库翻译。
- 为智能问数/DataAgent 提供字段查询、多关键词检索、全语种多语、血缘多语、
  模型同步与数据源翻译接口，按权限过滤候选并限制查询条数。
- 参与 DataMaster/DataAgent 产品化与 16 个 YonData 技能的规范、打包和市场发布，
  支撑 15 个技能统一版本发布；累计 800+ 次提交、覆盖 7 个仓库、143 个需求/缺陷单。

### 4.3 可选第二项目：Skill 工程化与智能问数诊断（3 条）

**YonData Skill 工程化与智能问数诊断 ｜ 2026 – 至今**

- 参与建设 16 个 YonData 技能与统一发布流水线：BIP/IUAP 规范校验、
  `skill-package.yaml` include/exclude、`project/_shared` 共享依赖注入、
  目录型/`.skill`/市场 `.tgz` 产物、`publish-market` 顺序发布与隔离安装验证。
- 完成存量技能规范整改：50 个顶层技能、24 个 dry-run 失败全部修复，
  结构提示从 29 条降至 13 条，消除重名与非法元数据，最终 50/50 通过。
- 建设 `data-query-diagnostics` 诊断技能：日志定位、接口出入参还原、
  SQL 结果核对、性能归因、自包含 HTML 报告（含耗时甘特图），
  支持智能问数「结果不对/为什么慢/接口查证」三类问题。

### 4.4 可选第三项目：YonWork 融合与多版本治理（2 条）

**YonData × YonWork 融合与多版本缺陷治理 ｜ 2025 – 至今**

- 参与 YonData 产物在 YonWork 中的加载与执行、多版本 YonWork 安装包管理、
  AI 原生导航菜单权限设计。
- 维护公有云 / V3R6 / V5 / V6 多版本 YonData 缺陷看板，累计闭环 143 个需求/缺陷单，
  覆盖语义模型、特征、ChatBI、数据智能体与技能链路。

### 4.5 按目标岗位的取舍

**① AI 应用 / Agent 平台工程师（匹配度最高）**

主推：ChatBI/DataAgent 数据供给、DataAgent 构建与发布、Skill 生态、诊断工具。
把「让 Agent 找得到、用得对、可验证」作为叙事主线；语义模型作为数据底座支撑，
不必展开所有字段细节。

首条建议写：

> 为企业级自然语言问数 Agent 建设数据供给与技能体系：通过字段检索、场景约束、
> 权限过滤和多语言元数据，让 Agent 在正确权限下召回正确的模型/字段；
> 参与 16 个 YonData 技能的规范、打包和市场发布。

**② 数据平台 / 语义层 / 指标平台工程师（匹配度第二）**

主推：语义模型字段检索、字段场景、字段层级/类别、特征体系、多语言、权限。
这部分技术深度最足，适合投数据平台、指标平台、语义层、BI 后端。

首条建议写：

> 负责语义模型元数据底座：字段检索表、字段场景、字段层级/类别、特征分析、
> 多语言与权限过滤，支撑智能问数、仪表板、自由报表和分析卡片多产品线。

**③ 研发效能 / 平台工程 / Skill 工程**

主推：Skill 规范、打包器、统一发布、市场验证、契约测试、诊断工具。
把「SOP as Code + 发布门禁 + 可验证」讲清楚；语义模型作为业务复杂度背景。

**④ Java 后端 / 企业应用**

主推：7 个仓库、143 个需求/缺陷单、跨仓协同、多租户、
权限、DDL/数据迁移、性能优化、单测。用功能覆盖证明交付密度和稳定性。

**⑤ 产品/解决方案方向**

主推：YonWork/Data 融合、AI 原生菜单权限、DataMaster 需求与接口、
多版本缺陷治理、原厂预置智能体与技能手册。技术细节退到次要位置。

### 4.6 技能关键词

Java、Spring、多租户 SaaS、语义模型、指标平台、元数据检索、字段血缘、
数据权限、RBAC/对象权限、多语言（i18n）、特征工程/特征平台、NL2SQL、
ChatBI、DataAgent、Agent Skills、SKILL.md、MCP、Skill 打包与市场发布、
SQL 解析/方言、EXPLAIN、单元测试、JUnit/Mockito、Git 多仓协同、
Python（技能脚本/诊断工具）、HTML 报告、可观测性/诊断。

### 4.7 不建议直接写进简历的内容

| 内容 | 原因 |
|---|---|
| 把团队 16 个技能写成「我主导」 | 除非你确实是负责人；用「参与/负责其中」更稳 |
| DataMaster 前端/桌面端细节 | 除非你实际做过；后端库表与接口可以写 |
| 具体内部系统名堆砌（YMC/YWB/JumpServer 等） | 与 YonData 主线关系弱，容易分散注意力 |
| 版本号 `15.16.21`、表名清单 | 面试可讲，简历上是噪声 |
| 「AI 自动完成问数」这类夸大 | 与你实际做的「数据供给 + 约束 + 验证」不符 |
| 无法举证的效率百分比 | 没有基线，容易被追问穿 |

---

## 五、口径与证据表（自用）

| 简历断言 | 证据（代码位置） | 建议口径 |
|---|---|---|
| 7 个仓库 / 143 个需求缺陷单 | `repos/` 代码 + 缺陷单 | 可直接写 |
| 字段检索表 | `ida_semantic_field_search` DDL、`SemanticFieldSearchServiceImpl` | 「设计并实现」 |
| 10 类字段场景 | `SceneType` | 「设计」 |
| 字段层级/类别 | `field_layer`、`FieldCategory` | 「设计」 |
| 特征体系 | `iuap-data-engine` 特征链路 | 「打通/负责」按实际 |
| ChatBI 字段接口 | `chatbi/handler/*` | 「提供/负责」 |
| DataMaster 库表 | 知识库 8 组表 | 「参与」 |
| DataAgent 构建发布 | `chatbi` 代码、知识库 5 组表 | 「参与」 |
| 16 个 YonData 技能 | skills 仓库 manifest | 「参与」 |
| 50/50 规范整改 | `docs/iuap-skill-standards-handoff-2026-07-29.md` | 「参与/完成」按实际 |
| 诊断技能 | `data-query-diagnostics/SKILL.md` | 「建设/参与」 |
| 12 类诊断词条 | `AnalyzeReportArticleCodeEnum` | 团队框架，谨慎用「参与」 |

---

## 六、面试追问准备

**Q：为什么要单独做字段检索表，不直接查语义模型？**

A：语义模型是完整 JSON，字段多、模型大，跨模型搜索需要遍历；检索表把「可检索的字段事实」
抽出来，加了租户、权限、层级、类别、多语言和索引，查询从「解析大对象」变成「索引命中」。
ChatBI/Agent 的召回是高频低延迟场景，不能每次都解析完整模型。

**Q：怎么保证 Agent 不越权？**

A：三层。第一层，检索表按 `ytenant_id` 隔离；第二层，召回前叠加数据权限和对象权限过滤，
无权限模型不进候选；第三层，DataAgent 场景权限在引擎层合并，支持按场景使用不同权限策略。

**Q：字段场景解决什么问题？**

A：企业字段不是都能过滤/分组/聚合的。场景把「能用在哪」变成显式元数据，设计器、
公式校验、语义模型保存和运行态共用一套规则，避免设计态允许、执行态报错。

**Q：特征为什么复杂？**

A：特征跨业务对象、档案、虚拟表、UNION、多选引用；还要处理精度、排序、懒加载、
多语言、真实方言翻译、多库翻译、列级透传和权限。任何一个环节不一致，都会导致
仪表板/报表/卡片结果不对。

**Q：你个人最大的贡献是什么？**

A：按事实讲：语义模型字段检索底座、字段场景、特征分析链路、ChatBI 数据供给接口，
以及跨 7 个仓库的缺陷/需求闭环。DataMaster/DataAgent 和 Skill 生态是团队协作，
我参与的是其中的数据供给、接口、规范和发布环节。

**Q：AI 在这份工作里起了什么作用？**

A：AI 是产品能力（问数/Agent），也是研发方式（技能、诊断、契约测试）。
但核心判断仍然是：数据要准、权限要对、结果要能核对。AI 放大的是检索和执行，
不是替代语义模型和权限设计。

---

## 附：事实核验命令

```bash
# 需求/缺陷单
git -C repos/iuap-data-common log --format=%s | grep -oE "(IA|BIP-BUG|YYY-DMP-F|YYY-TASK|SJZTGG)-[0-9]+" | sort -u | wc -l
# 字段检索表
grep -n -A30 "CREATE TABLE.*ida_semantic_field_search" repos/iuap-data-analytic/analytic-bootstrap/scripts/db/init/rdb/0001_iuap-data-analytic/0020_self/DDL/ida_semantic_field_search_20250712170743204.sql
# 字段场景
sed -n '1,80p' repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/samantic/enums/SceneType.java
# 技能清单
find repos/iuap-dp-skills/project repos/iuap-dp-skills/global -name SKILL.md | wc -l
# 诊断词条
grep -nE "^[[:space:]]+[A-Z_]+\(" repos/iuap-common-core/analyze-report/src/main/java/com/diwork/intelliv/workbench/anareport/enums/AnalyzeReportArticleCodeEnum.java
```
