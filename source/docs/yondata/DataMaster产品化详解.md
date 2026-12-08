# DataMaster / YonData 产品化详解

> DataMaster 是 YonData 的前身（2026-07-23 更名）。本文把「会话、模型、LLM/搜索、分享、订阅、关注、自定义知识、资源范围」这条产品线拆细：
> 先讲产品形态和功能规则，再讲 8 组核心表的字段与生命周期，最后给面试讲法和取舍。
>
> 说明：产品规则来自 `./YonBIP详细需求文档DataMaster&YonData20260616.md`；
> 表结构来自 `knowledge/codebase/持久化实体与库表/DataMaster*`。
> 面试时产品规则说「参与/负责其中」，表和服务说「我负责/参与」按你的实际参与度调整。

---

## 一、一句话定位

**DataMaster / YonData 不是一个聊天框，而是数据平台的 AI 统一入口：**
它把大模型、技能、数据平台资产（看板、分析模型、指标、自定义数据源）和业务知识组织在一起，
让用户从「问数」走到「分析、洞察、订阅、分享、行动」。
产品化要解决的是：**模型可配、专家可建、知识可管、结果可订阅、对话可分享、权限可继承。**

---

## 二、产品全景

### 2.1 形态

| 形态 | 说明 |
|---|---|
| DataMaster / YonData 桌面端 | 本期 V6 仅支持客户端；登录 BIP 租户后进入对话主界面 |
| YonWork 客户端 - Work 模块 | 上架后的数据智能体在能力中心使用 |
| YonWork 客户端 - Data 模块 | 数据智能体的设计、构建、运营入口 |
| Web 端（BIP 管理平台） | 数据智能体构建管理列表、设计态、发布、上架 |

### 2.2 数据专家（Agent）

预置 8 个专家：

| 专家 | 编码（示意） |
|---|---|
| DataMaster 主 Agent | `datamaster` |
| 数据开发专家 | `iuap-data-dev-agent` |
| 数据治理专家 | `iuap-data-govern-agent` |
| 指标开发专家 | `iuap-data-index-agent` |
| 智能问数专家 | `iuap-data-smartquery-agent` |
| 数据分析专家 | `iuap-data-analysis-agent` |
| 智能运维专家 | `iuap-data-ops-agent` |
| 集成开发专家 | `iuap-ipaas-flow-agent` |

本期还实现了「租户自建数据专家」：用户可新建专家、从已有 DataAgent 列表批量添加、
设置对象权限（用户/部门/角色，查看/编辑/管理）、关注/复制/删除。

### 2.3 物料与规格

- YonData 数据智能体：智能问数、数据分析；
- 数据治理/数据开发/指标开发/集成开发：独立规格；
- YonWork：预置智能问数，含智能查数、数据可视化、数据摘要、数据分析报告 4 个技能；
- 购买不同物料决定 Data 模块显示哪些导航、可用哪些技能。

---

## 三、主界面与交互

### 3.1 布局

- **左侧菜单**：开启新会话、我的订阅、数据专家、业务知识、技能、我的收藏、历史对话；可收起。
- **中间对话区**：输入框、我的订阅 + 场景推荐。
- **右侧产物区**：回答有图表/报告时展开三栏，展示产物文件、预览效果。
  - 产物文件包含输入、输出；如输出 `销售业绩分析报告.html`，右侧预览。
  - 文件右上角：全屏、刷新、收藏、下载（压缩包）、分享、发起任务。

### 3.2 输入框功能栏

| 功能 | 规则 |
|---|---|
| 添加数据来源 | 指标库、分析模型、分析看板、上传文件；默认不选，支持多选 |
| 联网搜索 | 开关，默认关闭；未配置服务商时跳转配置 |
| 知识库 | 选择业务知识文件，默认不选 |
| 选择技能 | 技能列表，默认不选 |
| 数据专家 | 选择专家（原数据智能体对象） |
| 快捷短语 | 列表、添加；默认没有 |
| 清空上下文 | 清空当前会话内容，新起会话 id；历史仍可查看 |
| 发送 / 停止回答 | 发送 query；回答中可停止 |

### 3.3 数据来源选择细节

- **指标库**：指标列表，展示业务信息、技术信息、可用维度；示例数据 limit 10；支持搜索、多选。
- **分析模型**：语义模型、数据源、汇总模型、数据模型；展示表结构、预览数据 limit 100；支持搜索、多选。
- **分析看板**：仪表板、自由报表、分析卡片、移动页面；支持搜索、多选。
- **上传文件**：最多 10 个；图片 ≤10M（jpg/jpeg/png）；文件 ≤50M（txt/docx/pdf/csv/xlsx）。
- 选中的资源回显到输入框，作为本次对话上下文。

### 3.4 消息与回答操作

- **用户消息**：重新发送（覆盖当前消息，二次确认）、编辑（回显输入框）、复制、消息时间戳。
- **回答**：复制（文字/Markdown）、重试、收藏（成对勾选）、分享（成对勾选、生成链接、有效期、取消分享）、复制 traceId（核查日志）、时间戳。
- **快捷键**：`/` 唤起技能、`@` 召唤专家、`#` 选择看板范围、`=` 选择分析模型、`Enter` 发送、`Alt+Enter` 换行、`Ctrl+K` 新会话、`Ctrl+↑/↓` 切换 Query、`Ctrl+F` 搜索。

### 3.5 设置

- 包含用量（Token 消耗）、显示提示词、思考内容自动折叠、消息大纲、消息样式（气泡/简洁）、对话导航按钮；
- 显示预估 Token 数、长文本粘贴为文件（阈值 500，范围 500–1000）、Markdown 渲染输入、发送快捷键。

### 3.6 异常

- 单租户升级失败：提示无法使用，联系管理员；
- 大模型 API 失效/无法调通：提示「API Key 无效」，支持快速跳转大模型配置；
- 缺失时间的消息不展示时间戳，不报错、不影响其他消息。

### 3.7 面试讲法

> 「主界面看起来是聊天，实际是上下文注入器：数据来源、知识、技能、专家、模型、快捷短语
> 都在发送前被组装进请求；回答侧还要处理重试、收藏、分享、traceId、Token 用量和异常降级。」

---

## 四、大模型配置（LLM）

### 4.1 产品规则

- 预置 13 个服务商：用友大模型 + 国内大模型服务商；内置服务商 API 协议/地址自动回显。
- 支持新增自定义服务商：名称、API Key、API 地址、协议类型、自定义请求头。
- 协议类型：OpenAI、Anthropic、Gemini、OpenAI-Response、Azure OpenAI、New API、CherryIN、Ollama（本期前 4 个）。
- 模型配置：模型 id、名称、分组、类型（推理/文本/图片）、温度、上下文长度、最大输出 token。
- API Key 检测：调用服务商 API 验证有效性；无效不允许启用。
- 默认模型：唯一；默认服务商被停用/删除时，提示先改默认模型。
- 模型切换语义：
  - 已发送的 query 继续用旧模型回答；
  - 新会话用新模型；
  - 改默认模型不影响历史 query；
  - 从历史会话新开对话，回显默认模型。
- 异常：Key 过期/余额不足，提示连接失败。

### 4.2 表 `ida_data_master_llm_config`

| 列 | 含义 |
|---|---|
| `id` | 配置主键 |
| `ref_id` | 关联 DataMaster 根模型 id（logical/no-FK） |
| `b_active` | 激活状态；activate 时同 refId 其它配置置 0 |
| `b_open` | 开启状态；active=1 时强制 open=1 |
| `model_scope` | 0 系统预置、1 用户自定义 |
| provider 字段 | `provider_name`、`provider_type`、`model_remark`、`protocol`、`default_model`、`chat_type`、`base_url`、`api_key` |
| `metadata` | 扩展 JSON |
| 索引 | `(ytenant_id, ref_id, b_active)`、`(ytenant_id, ref_id, b_open)` |

**关键规则**

- `activate` 在事务里关闭同 refId 其它 active 行，再把当前行 `active=1/open=1`；
- `deactivate` 只置 `active=0`；`updateOpenStatus` 只改 `open`；
- 直接 update 成 active=1 不会像 activate 那样关闭其它行；
- DDL 没有 unique，并发下单 active 需要业务/事务保证；
- 删除支持按 `id + tenant` 和 `ref_id + tenant` 批量删；根模型删除当前未观察到级联。

### 4.3 面试讲法

> 「大模型配置不是简单存个 Key：要做多服务商抽象、协议适配、模型列表、默认模型唯一性、
> 启停/激活状态机，以及对话中切换模型的语义——已发出的 query 绑定旧模型，新会话才用新模型。」

---

## 五、数据专家

### 5.1 产品规则

- 入口：左侧「数据专家」，默认「我创建的」或「全部」Tab。
- Tab：我创建的、我关注的、最近聊过、全部。
- 新建：设计态配置名称、简介、分析模型范围、开场 query、标签等。
- 从已有列表添加：树形 DataAgent 列表，只展示有权限的智能体；批量勾选；添加后归属当前用户，**与 DataAgent 对象脱离关系**（DataAgent 删除/修改不影响 DataMaster）。
- 卡片操作：新会话、关注、复制（名称自动加序号）、设置权限、删除。
- 关注：加入「我关注的」；取消关注移出。
- 最近聊过：按会话最近发起时间倒序；删除会话后自动重排。
- 权限：对象授权，支持用户/部门/角色，查看/编辑/管理；他人授权只给查看时，隐藏设置权限/删除。
- 上限：单用户自建 + 批量添加最多 200 条；达到上限按钮置灰。
- 删除：二次确认；有历史会话时提示「会话仍保留但无法基于该专家新建对话」。

### 5.2 与 DataAgent 的关系

- 从 DataAgent 添加时，复制简介、名称、开场 query、模型范围、业务知识；
- 添加后是独立对象，不随 DataAgent 变更；
- 这体现了「数据专家是 DataMaster 的产品对象，不是 DataAgent 的别名」。

### 5.3 面试讲法

> 「数据专家本质是把 Agent 产品化成可管理、可授权、可关注的资产：
> 预置专家按物料开放，租户专家可自建/从 DataAgent 导入，权限到用户/部门/角色，
> 上限 200 条，删除后历史会话保留但不能新建。」

---

## 六、引导推荐与思考审查

### 6.1 引导推荐

五个场景：

1. 首次进入：按用户身份、节点服务权限、分析服务权限、技能，推荐提问场景；
2. 非首次：结合历史提问 + 权限 + 技能；
3. 选择技能/分析范围/专家后：按技能功能、分析范围、专家知识推荐 query；
4. 输入过程中：按模型/看板/业务知识/历史提问补全 query，Tab 接受；
5. 回答后：推荐进一步提问；一次 3–5 个，支持「换一换」3 批；
6. 用户显式要求推荐。

规则：推荐不能与用户输入冲突，不能推荐无权限资源。

### 6.2 思考与审查

- 展示思考中标识、流式输出、任务完成标识、任务耗时、调用技能、模型/业务知识、工具调用；
- 高质量场景采用双 Agent：Generator + Critic（语义对齐 + 数据正确性），输出置信度 + 数据来源；
- Critic 反馈修改建议，Generator 重生成，最多 2–3 轮；
- 也利用模型自身 thinking 模式和 ReAct（Thought → Action → Observation → Reflection）。

### 6.3 面试讲法

> 「推荐不是随机提示词：它要结合用户权限、分析范围、专家知识和历史提问；
> 审查则是双 Agent/ReAct 的思路，先保证语义对齐和数据正确，再给结论。」

---

## 七、知识管理（数据来源 + 业务知识）

### 7.1 数据来源：五类

1. **看板服务**：原厂发布、租户级发布；
2. **看板对象（未发布）**：我创建的、授权给我的；
3. **分析模型**：原厂预置、我创建、授权给我；
4. **指标**：全部指标；
5. **自定义数据源**：Excel 等。

### 7.2 动态变量（核心机制）

- 看板服务、指标默认开启「动态变量」：按用户权限自动拉取全部原厂/租户发布资源；
- 用户手动移除任意一条动态加载资源 → **该分类动态变量整体失效**，降级为用户级自定义范围；
- 「关闭并移除」= 清盘：列表归零，回收站保留，但**回显链中断**，之后权限恢复也不自动回显；
- 权限失效 ≠ 用户主动移除：
  - 权限被收回 → 自动移入回收站（标记「权限失效」）；
  - 权限恢复 → 自动回显（前提是没清盘、没被用户主动移除）；
- 自定义添加：搜索 + 分类 Tab + 最近推荐 8 条；支持多选；
- 跨分类多选 → 发起新会话，把看板/模型/指标/自定义数据源一起注入上下文。

### 7.3 业务知识

- 上传文件，解析为文本，标题为文件名，`know_type` 为「解析后的文件内容」；
- 内容去空白后 ≤100000 字符；
- 列表返回 id/title/type/createdDate，不返回正文；
- 支持批量删除；
- 表不负责 RAG/向量索引，索引由外部 owner 维护。

### 7.4 表 `ida_data_master_knowledge`

| 列 | 含义 |
|---|---|
| `id` | 知识主键 |
| `ref_id` | 关联 DataMaster id |
| `know_type` | 知识类型（默认 0，文件内容） |
| `know_title` | 标题（文件名） |
| `know_content` | 解析后的文本（≤100000 字符） |
| `ytenant_id` / 审计 | 租户与审计 |

### 7.5 资源范围表

**`ida_data_master_scope`**

| 列 | 含义 |
|---|---|
| `ref_id` | DataMaster id |
| `scope_type` | 多态类型编码（如 SEMANTIC、IINDEX_IDIMENSION） |
| `obj_id` | 资源对象 id |
| `scope_action` | 1 勾选、0 忽略 |
| 唯一键 | `(ytenant_id, ref_id, scope_type, obj_id)` |

**`ida_data_master_scope_config`**

- 看板对象开关：`analysis_*`、`mb_analysis_*`、`psd_bigscreen_*`、`magnet_*`、`report_*` 的「我创建/授权」；
- 看板服务开关：对应 `*_publish` 原厂/租户发布；
- 模型/指标开关：`model_origin_preset`、`model_my_created`、`model_authorized`、`metric_authorized`；
- 没有 `(ytenant_id, ref_id)` unique，物理上允许重复行；应用层按单行 upsert。

**资源计算**

- `/compute`、`/computeLite`：先读 config（缺失用默认），再批量读 custom scope，按 `scope_type` 收集/合并/排序；
- `SEMANTIC` 走 DataObject，`IINDEX_IDIMENSION` 单独走指标库；
- scope 只保存用户勾选/忽略覆盖，默认候选仍由开关、权限、对象/服务缓存计算。

### 7.6 面试讲法

> 「知识管理最难的是动态变量：默认跟随权限自动加载，用户一移除就整体降级为自定义；
> 权限失效进回收站、恢复自动回显，但『清盘』会切断回显链。
> 这是一个有状态、不可逆的状态机，不是简单的增删列表。」

---

## 八、联网搜索

### 8.1 产品规则

- 内置 4 个服务商：Bocha（博查）、Zhipu（智谱）、Metaso（秘塔）、Tavily；
- 配置：默认搜索引擎、API Key、API 地址；检测成功后才能设为默认；
- 主界面对话框下方「联网搜索」开关；未配置时点击跳转配置；
- 场景：实时信息（天气）、行业动态、与租户数据交叉分析。

### 8.2 表 `ida_data_master_search_config`

| 列 | 含义 |
|---|---|
| `ref_id` | DataMaster id |
| `default_provider` | 默认服务商 |
| `include_date` / `result_count` / `compression_method` | 搜索参数 |
| `blacklist` / `whitelist` / `blacklist_subscription` / `whitelist_subscription` | 黑白名单 |
| `provider_config_list` | 服务商配置 JSON |
| `provider_type` | 0 API 服务商、1 本地搜索 |
| `metadata` | 扩展 JSON |

**运行消费**：`WebSearchServiceImpl#search` 用 `dataMasterId` 查配置 → 匹配 `defaultProvider` → `SearchEngineFactory` 路由。

### 8.3 面试讲法

> 「联网搜索是服务商抽象 + 配置状态 + 运行时路由：默认服务商、黑白名单、参数都在配置表，
> 执行时按 dataMasterId 找到配置再路由到具体引擎。」

---

## 九、订阅

### 9.1 产品规则

- **个人订阅**：给自己订阅；完全自控增删改查。
- **共享订阅**：给多人/部门/群组/角色订阅；创建者管规则，接收者只能查看/退订/静音；组织架构变化自动覆盖新成员。
- **对话式创建**：用户输入自然语言 → 意图识别 → 校验最小必填「订阅触达时间 + 订阅内容」→ 缺失则多轮补全 → 回显完整方案 → 二次确认 → 创建成功。
- **配置项**：任务名称、订阅内容、触发条件、周期（间隔/Cron）、有效期（默认 7 天）、智能跳过（节假日/双休日）、接收人、数据权限模式（按发送人/按接收人）。
- **消息中心**：未读/已读分组、全部标记已读、全部删除、单条已读/删除；消息长期留存。
- **订阅管理**：我订阅的、分享给我的（本期不做）；启停开关、编辑、删除；仅创建人可操作。
- **立即执行**：创建后可立即推送一次看效果。
- **异常**：超出数据平台能力范围时，提示调整并给示例。

### 9.2 表 `ida_data_master_subscription`

| 列 | 含义 |
|---|---|
| `id` | 订阅主键，同时作为远程 `ScheduleBase.taskId` |
| `ref_id` | DataMaster id |
| `define` | 订阅时的完整 chat 请求体 JSON |
| `subscription_title` / `subscription_content` / `user_intent` | 标题、提示词、原始意图 |
| `subscriber` | 订阅人（可不同于 created_by） |
| `cron_expression` / `start_date` / `end_date` | 调度表达式与生效区间 |
| `b_active` | 激活状态；停用删除远程调度，激活重新注册 |
| `last_execute_date` | 最后尝试执行时间（成功/失败都回写） |
| `metadata` | 扩展 JSON |

**`ida_data_master_subscription_message`**

- `ref_id` 关联订阅 id；
- `content` 保存执行生成的 AI 响应/事件 JSON；
- `b_read` 已读状态；`b_stream` 是否流式；
- `metadata` 写 triggerId、executeTime、eventCount、requestBody。

### 9.3 生命周期

1. 创建订阅：校验必填 → 解析 define（DTO 或缓存 `dataMasterChatId`）→ 保存 → 注册远程调度（失败抛异常回滚）；
2. 调度回调：`scheduletask` 创建执行历史 → 反射到 `DataMasterSubscriptionExecService.execute`；
3. 执行：校验 active/日期 → 用 subscriber + tenant 生成 token，恢复订阅人上下文 → 执行 chat → 落订阅消息 → 回写 `last_execute_date`；
4. 删除/停用：先删远程调度（失败只记日志），再删本地；停用删除远程调度，激活重新注册；
5. 消息：列表/计数/已读/未读/按模型批量已读；删除订阅当前未观察到级联删消息，有 orphan 风险。

### 9.4 面试讲法

> 「订阅是把对话变成定时任务：自然语言先补全时间和内容，再生成 cron 注册到调度中心；
> 执行时用订阅人身份生成 token，保证数据权限；本地订阅 id 直接作为远程 taskId，
> 但远程调度和本地 DB 不是同一事务，所以失败策略要单独设计。」

---

## 十、分享

### 10.1 产品规则

- 对话结尾「对话转发」→ 勾选对话（问答成对）→ 生成链接 → 复制；
- 其他浏览器打开链接，**无需登录**，以分享者的数据权限展示；
- 分享有效期：默认永久，可自定义日期范围；支持取消分享；
- 分享产物是 HTML 快照；移动端友空间暂不支持预览 HTML，只能看文本；
- 对话/历史会话被删除，已分享链接一并失效，打开提示页面不存在。

### 10.2 表 `ida_data_master_share`

| 列 | 含义 |
|---|---|
| `ref_id` | DataMaster id |
| `session_id` | 会话 id |
| `message_ids` | 被分享消息 id 的 JSON 数组 |
| `share_code` | 分享码，全局唯一 |
| `share_title` / `share_status` / `e_share_scope` | 标题、状态、范围 |
| `b_password_protected` / `password` | 是否密码保护、密码（加密存储） |
| `expire_date` | 过期时间，NULL 永久 |
| `view_count` / `last_view_date` | 查看统计 |
| `metadata` | 创建时合并 longUrl/shortUrl |

### 10.3 生命周期与风险

- create：校验 shareCode 非空且全局唯一 → 序列化 messageIds → 生成长短链接写 metadata → 保存；
- read：按 id/shareCode/refId/sessionId/createdBy 查询；`getShareWithMessages` 解析 messageIds 后按 id 查消息；
- update：替换非空字段；不重新生成短链接，metadata 可能被覆盖；
- delete：按 id/refId/sessionId + tenant 删除；
- 风险：create 未校验 ref_id/session_id/message_ids 真实存在；根模型/会话删除是否级联分享未闭环。

### 10.4 面试讲法

> 「分享是快照 + 权限代理：分享码全局唯一，消息 id 用 JSON 存，链接以分享者权限展示；
> 删除会话要联动失效链接，这是产品规则，也是数据一致性要求。」

---

## 十一、历史会话

### 11.1 产品规则

- 左侧历史列表顺序：历史会话 > 订阅会话 > 专家会话 > 最近会话；
- 标题由首轮 query 自动生成（20 字），可重命名（1–20 字，不允许为空）；
- 置顶：置顶组内按最后更新时间倒序；非置顶组按最后更新时间倒序；
- 删除：二次确认，提示分享链接一并删除；批量操作；
- 时间展示规则：刚刚/几分钟前/半小时前/小时/时:分/昨天/MM-DD/跨年；
- 删除当前对话后自动创建空白对话。

### 11.2 表 `ida_data_master_conversation`

| 列 | 含义 |
|---|---|
| `ref_id` | DataMaster id |
| `conversation_title` | 标题 |
| `e_conversation_source` | 0 标准对话、1 订阅、2 数据专家 |
| `source_id` | 来源对象 id（多态） |
| `b_pinned` / `pinned_time` | 置顶状态/时间 |
| `last_message_time` | 最近消息时间，用于排序 |
| `device_id` / `think_level` / `metadata` | 设备、思考强度、扩展 |
| 索引 | `(tenant, ref_id)`、`(tenant, last_msg_time)`、`(tenant, source_id)` |

### 11.3 表 `ida_data_master_conversation_message`

| 列 | 含义 |
|---|---|
| `ref_id` | 会话 id |
| `i_sequence_no` | 会话内消息序号；未传时 Redis 锁 + 最大序号 +1 |
| `e_role` | user/assistant |
| `content` / `e_content_type` | 内容/类型 |
| `token_count` | Token 数 |
| `e_feedback_type` / `feedback_content` | 点赞/点踩 |
| `metadata` / `trace_id` | 扩展 JSON / 链路追踪 |
| 索引 | `(tenant, ref_id, sequence_no)` |

### 11.4 生命周期与风险

- 会话 create：写当前租户，默认 pinned=0、lastMessageTime=now；
- 消息 create：写当前租户，序号用 Redis 锁生成，保存后更新会话 lastMessageTime；
- 删除会话当前未观察到自动删消息（orphan 风险）；删除消息不回算 lastMessageTime；
- `source_id` 是订阅/分享/专家多态 id，不能画成单一 FK。

### 11.5 面试讲法

> 「会话模型的关键是排序和序号：lastMessageTime 决定列表顺序，消息序号用 Redis 锁保证并发下不乱序；
> 会话来源分标准/订阅/专家，source_id 是多态引用，不能当单一外键。」

---

## 十二、8 组核心表总览

| 表组 | 物理表 | 作用 | 关键设计 |
|---|---|---|---|
| 模型定义 | `ida_data_master_agent` | DataMaster 根模型 `define` JSON | 租户 + 创建人索引；checkAndCreate 自动建空模型 |
| 模型能力 | `ida_data_master_llm_config`、`ida_data_master_search_config` | LLM/搜索配置 | `ref_id` 逻辑关联；active/open 状态；provider JSON |
| 会话消息 | `ida_data_master_conversation`、`ida_data_master_conversation_message` | 会话头/消息明细 | 来源多态、置顶、lastMessageTime；Redis 锁序号 |
| 分享 | `ida_data_master_share` | 分享码、消息 id JSON、长短链接 | share_code 全局唯一；密码/过期/查看统计 |
| 订阅 | `ida_data_master_subscription`、`ida_data_master_subscription_message` | 订阅配置/执行消息 | id 兼任远程 taskId；cron/有效期；subscriber 身份执行 |
| 关注 | `ida_data_master_follow` | 用户关注数据专家 | 唯一键 `(tenant, user, ref_id)`；ref 指向 DataObject |
| 自定义知识 | `ida_data_master_knowledge` | 上传知识文本 | `know_content` ≤100000 字符；不负责 RAG 索引 |
| 资源范围/开关 | `ida_data_master_scope`、`ida_data_master_scope_config` | 资源选择覆盖/开关 | scope 多态类型；config 多开关；compute/computeLite |

### 共同设计模式

1. **`ref_id + ytenant_id` 逻辑关联，不建 FK**：跨表删除/级联由 service 编排，DDL 不强制；
2. **租户隔离**：所有查询带 `ytenant_id`；
3. **审计列**：created_by/date、last_modified_by/date、ts；
4. **JSON 扩展**：define、metadata、provider_config_list、message_ids 都是 JSON，不拆子表；
5. **删除策略不统一**：根模型删除当前未观察到级联 LLM/search/conversation/message/share/subscription/scope；
   会话删除未观察到级联消息；订阅删除未观察到级联订阅消息——存在 orphan 风险，需要按 owner 复核；
6. **状态机**：LLM active/open、订阅 active、动态变量、分享 status/expire；
7. **并发**：消息序号 Redis 锁；LLM active 事务；订阅远程调度非同一事务。

### 面试讲法

> 「这 8 组表体现了一个典型的企业级 AI 产品建模思路：
> 根模型 + 配置 + 会话/消息 + 分享 + 订阅 + 关注 + 知识 + 资源范围；
> 全部用 ref_id + tenant 做逻辑关联，不建 FK，换取跨服务/跨版本演进的灵活性；
> 代价是删除/级联/一致性要靠 service 编排，这也是我重点验证的地方。」

---

## 十三、面试主故事：把 DataMaster 从「提示词」做成产品

**S（背景）**

DataMaster 早期更像一个对话入口：模型、知识、数据范围、会话都靠人喂。
要变成可售卖的 YonData，需要模型可配、专家可建、知识可管、结果可订阅、对话可分享、权限可继承。

**T（任务）**

把对话产品化：定义主界面交互、LLM/搜索配置、数据专家、知识管理、订阅、分享、历史会话，
并设计对应的持久化模型和生命周期。

**A（行动）**

- 主界面：三栏布局、输入框数据来源/知识/技能/专家/模型、消息操作、设置、异常降级；
- LLM：多服务商/协议、模型列表、默认模型、启停/激活、切换语义；
- 数据专家：预置 + 自建 + 从 DataAgent 导入、关注/复制/权限/200 上限；
- 知识管理：五类数据来源、动态变量状态机、自定义添加、权限失效/恢复/清盘；
- 订阅：对话式创建、最小必填、cron/有效期、subscriber 身份执行、消息中心；
- 分享：问答成对、分享码、链接、过期、删除失效；
- 历史：标题/置顶/删除/批量、消息序号、lastMessageTime；
- 表：8 组表、ref_id + tenant、逻辑关联、JSON 扩展、状态机、并发与 orphan 风险。

**R（结果）**

- 产品从「聊天框」变成「模型可配、专家可建、知识可管、结果可订阅、对话可分享」的 AI 入口；
- 表结构支撑多租户、多模型、多专家、多来源会话、订阅调度和分享快照；
- 明确了删除/级联/orphan/并发等边界，为后续稳定性验证提供清单。

**取舍（面试官爱问）**

- 为什么不建 FK？→ 跨服务/跨版本演进、逻辑关联、删除策略由 service 编排；代价是一致性要自己保证。
- 为什么订阅 id 兼作远程 taskId？→ 简单、可追溯；代价是远程调度和本地 DB 非同一事务，失败要补偿。
- 为什么分享用 message_ids JSON？→ 一次分享多轮问答，JSON 比中间表轻；代价是无法用 FK 保证消息存在。
- 为什么动态变量不可逆？→ 用户手动移除代表显式意图，继续自动加载会覆盖用户选择；清盘是更强的显式意图。

---

## 十四、按岗位的讲法

| 岗位 | 主讲 | 弱化 |
|---|---|---|
| AI 产品/Agent 平台 | 主界面上下文注入、数据专家、知识管理动态变量、订阅/分享、思考审查 | 表字段细节 |
| Java 后端/企业应用 | 8 组表、ref_id + tenant、状态机、Redis 序号、远程调度、orphan/级联 | 产品交互细节 |
| 数据平台/语义层 | 数据来源五类、scope/compute、知识管理、权限失效/恢复 | 订阅/分享 |
| 产品/解决方案 | 产品形态、物料/规格、专家、订阅、分享、历史会话、跨端 | 代码/表细节 |

---

## 十五、证据索引

| 内容 | 文档 |
|---|---|
| 主界面、LLM、数据专家、知识管理、联网搜索、订阅、分享、历史 | `./YonBIP详细需求文档DataMaster&YonData20260616.md` |
| 8 组表字段/生命周期 | `knowledge/codebase/持久化实体与库表/DataMaster*/1.概览.md` |
| 数据智能体业务说明 | `knowledge/domains/di/data-platform/data-platform-public/data-agent/business.md` |
| 数据智能体构建器需求 | `./YonBIP数据平台-数据智能体构建详细需求文档-2026.md` |
| 设计原型截图 | `./数据智能体设计原型截图.docx` |
| 专家物料/产品形态 | `./数据平台专家在YonWork和DataMaster中物料_20260715.pptx` |
