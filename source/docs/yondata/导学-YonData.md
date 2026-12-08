# 导学-YonData

> 项目：YonData 数据智能体平台（含 DataMaster，2026-07-23 更名）——企业自然语言问数的 AI 原生数据平台。
> 本导学面向「要读懂这个项目并能在面试中讲出来」的学习者。源码版本以当前工作区 `repos/` 检出为准。
> 配套面经见 [面经-YonData.md](面经-YonData.md)。

---

## 1. 前置知识（面试高频标注）

| 知识点 | 为何需要 | 在本项目中的位置 | 高频度 |
|---|---|---|---|
| 多租户 SaaS 与租户隔离 | 所有表、所有查询都按租户（`ytenant_id`）隔离，是整套设计的底色 | 字段检索、DataMaster 8 组表、成员值 `fpk` 计算都带租户 | 高 |
| 语义模型 / 指标 / 维度 | 问数的「数据侧」本体：先有模型和字段，才有检索和 SQL | 语义模型字段检索、字段场景、特征体系 | 高 |
| NL2SQL 与 RAG 召回 | 理解大模型为什么需要「建表 SQL + 成员值示例」 | `AgentSqlInfo.member_info`、业务知识召回 | 高 |
| 关系表索引与权限过滤 | 为什么字段召回用关系表而不是向量库 | `ida_semantic_field_search` 复合索引 | 高 |
| 状态机设计 | 动态变量、订阅、分享、LLM 配置都有显式状态 | 资源范围开关、订阅生命周期 | 高 |
| 异步编排与一致性边界 | 保存成功 ≠ 知识就绪，同步失败只记日志 | `save` 接口后的异步同步 | 中 |
| SQL 方言 / 多语言 | 同一语义模型跨数据库、跨语种 | 特征体系的多库翻译、行存多语 | 中 |

---

## 2. 重点亮点与学习顺序（先看这个）

| 亮点标题 | 为什么重要 | 通用技术关键词 | 先看哪些文件（点击直达） | 建议学习顺序 |
|---|---|---|---|---|
| 权限感知的字段检索底座 | 整个问数链路的入口，也是个人主导度最高的一块 | 检索索引 / 权限过滤 / 复合索引 / 分片批量 | [SemanticFieldSearchServiceImpl.java](../../repos/iuap-data-common/datasource-provider/src/main/java/com/diwork/intelliv/workbench/semantic/service/impl/SemanticFieldSearchServiceImpl.java)、[字段检索表 DDL](../../repos/iuap-data-analytic/analytic-bootstrap/scripts/db/init/rdb/0001_iuap-data-analytic/0020_self/DDL/ida_semantic_field_search_20260531141427128.sql)、[SceneType.java](../../repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/samantic/enums/SceneType.java)、[FieldCategory.java](../../repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/samantic/enums/FieldCategory.java) | 1 |
| 字段场景约束 | 把「字段能不能用、用在哪」提前到设计态 | 场景建模 / 设计态校验 / 嵌套继承 | [SceneType.java](../../repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/samantic/enums/SceneType.java)、[config 版 SceneType.java](../../repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/metamodel/semantic/config/SceneType.java) | 2 |
| 特征体系与多库多语适配 | 复杂业务对象可分析的难点所在 | 多语言 / 方言适配 / 列级透传 | `iuap-data-engine` 特征链路、行存多语相关提交 | 3 |
| Agent 数据供给与场景权限 | Agent 与报表共用模型但权限策略可不同 | 场景化权限 / 上下文标记 / 缓存隔离 | [DataAgentScenarioPermissionHelper.java](../../repos/iuap-data-common/datasource-provider/src/main/java/com/diwork/intelliv/workbench/semantic/service/helper/DataAgentScenarioPermissionHelper.java)、字段查询接口 | 4 |
| 产品化状态建模（DataMaster 8 组表） | 从「一个提示词」到可配置产品的持久化设计 | 逻辑关联 / 状态机 / JSON 扩展 / orphan 边界 | [8 组表知识入口](../../knowledge/codebase/持久化实体与库表/README.md)、[DataAgentController.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/controller/DataAgentController.java)（`/save`） | 5 |
| 成员值同步与复用（fpk） | 大模型写 SQL 必须知道真实枚举值 | 血缘指纹 / 共享缓存 / 幂等同步 | [DbFieldKnowService.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/service/impl/DbFieldKnowService.java)、[SyncKnowServiceImpl.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/service/impl/SyncKnowServiceImpl.java)、[DataAgentUtil.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/utils/DataAgentUtil.java)（`getFilterValueDsl`） | 6 |
| Skill 制品工程 | 技能可发布、可校验、可回滚的工程化 | 制品规范 / 校验门禁 / 市场发布 | [Skill 开发规范 PDF](../../repos/iuap-dp-skills/BIP Skill开发规范-V1.1.pdf)、打包脚本、50/50 校验 | 7 |

---

## 3. 必备知识点（精简 checklist）

- [ ] `ida_semantic_field_search` 的字段构成（名称/编码/别名/类型/分析类型/多语/层级）与复合索引。
- [ ] 为什么字段召回用关系表而非 ES/向量：权限、一致性、结构化精确匹配三个理由。
- [ ] 10 类字段场景（查询/过滤/分组/排序/聚合/表达式/UNION/嵌套/关联档案/高级计算）解决什么问题。
- [ ] 字段类别三类：普通字段 / 层级维度 / 模型指标；`field_layer` 语义层/非语义层。
- [ ] DataAgent 场景权限：`requestSource` 标记、`CUSTOM` / `FOLLOW_REPORT` 两种模式、引擎层合并不污染缓存。
- [ ] DataMaster 8 组核心表 + 七条共同设计模式（`ref_id + tenant` 逻辑关联、JSON 扩展、状态机、孤儿风险）。
- [ ] 三个机制：动态变量状态机、订阅 = 对话 + 调度、分享 = 快照 + 权限代理。
- [ ] 成员值为什么必须取、`fpk` 怎么算（血缘哈希）、同步的 5 万条/100 字符/日期跳过限制。
- [ ] 业务知识两层：补充提示词（永久生效）vs 知识文件（语义召回 + 二次精排）。
- [ ] Skill 规范校验与统一发布（50/50、15 个技能统一发布）。

---

## 4. 推荐阅读（结合仓库）

| 主题 | 通用技术点 | 建议阅读位置（点击直达） | 预计时间 | 读完能回答什么 |
|---|---|---|---|---|
| 字段检索实现 | 检索索引 / 权限过滤 / 分片 IN | [SemanticFieldSearchServiceImpl.java](../../repos/iuap-data-common/datasource-provider/src/main/java/com/diwork/intelliv/workbench/semantic/service/impl/SemanticFieldSearchServiceImpl.java) | 45 分钟 | 检索表怎么同步维护？分片查询为什么？ |
| 字段场景定义 | 场景建模 | [SceneType.java（enums）](../../repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/samantic/enums/SceneType.java) 与 [SceneType.java（config）](../../repos/iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/metamodel/semantic/config/SceneType.java) | 20 分钟 | 10 类场景分别是什么、嵌套规则 |
| 场景权限 | 场景化权限 / 缓存隔离 | [DataAgentScenarioPermissionHelper.java](../../repos/iuap-data-common/datasource-provider/src/main/java/com/diwork/intelliv/workbench/semantic/service/helper/DataAgentScenarioPermissionHelper.java) | 20 分钟 | Agent 与报表权限怎么不互相污染 |
| DataAgent 保存接口 | 整对象保存 / 异步同步 | [DataAgentController.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/controller/DataAgentController.java)（`/save`）→ [DataAgentService.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/service/impl/DataAgentService.java) | 45 分钟 | save 会动哪些表？为什么保存成功不等于知识就绪 |
| 成员值同步 | 血缘指纹 / 幂等同步 | [DbFieldKnowService.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/service/impl/DbFieldKnowService.java)、[SyncKnowServiceImpl.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/service/impl/SyncKnowServiceImpl.java)、[DataAgentUtil.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/utils/DataAgentUtil.java)（`getFilterValueDsl`） | 40 分钟 | fpk 怎么算、为什么共用、限制是什么 |
| 业务知识链路 | RAG 召回 / 精排 | [SyncKnowServiceImpl.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/service/impl/SyncKnowServiceImpl.java)（`getBusinessKnowledge`、`ragDataQuery`、`chooseKnow`） | 30 分钟 | 知识分几层、为什么二次精排 |
| 8 组表 | 逻辑关联 / 状态机 / orphan | [持久化实体与库表 README](../../knowledge/codebase/持久化实体与库表/README.md)（`DataMaster*/1.概览.md` 八组） | 60 分钟 | 不建外键的代价、删除级联风险在哪 |
| 需求文档 | 产品规则 | [YonBIP详细需求文档DataMaster&YonData20260616.md](现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md) | 60 分钟 | 订阅/分享/知识的产品规则原文 |
| 技能规范 | 制品规范 / 门禁 | [BIP Skill开发规范-V1.1.pdf](../../repos/iuap-dp-skills/BIP Skill开发规范-V1.1.pdf)、打包与统一发布脚本 | 30 分钟 | 50/50 校验指什么 |

---

## 5. 自学提醒

- 若某文件或原理看不懂，请继续追问 AI；本技能负责给学习路径与题目，不提供逐行讲解。
- 先按「重点亮点」表的顺序读，不要从目录第一页开始。
- 读代码时始终带一个问题：**这一层是给谁用的——模型、前端、还是另一个服务？** 这个项目最容易被"内部名词"带偏。

---

## 6. 项目技术定位

**后端 / AI 应用 / 数据（交叉）**：产品是 AI 应用（自然语言问数 + Agent），核心难点在数据侧（语义模型、检索、权限、多语）与产品化持久化（状态机、订阅分享），实现以 Java 后端为主、技能脚本用 Python。既不是纯前端，也不是纯算法。

---

## 7. 核心原理解析（问题 -> 机制 -> 在本项目中的落点）

1. **结构化元数据检索（检索索引 + 权限过滤）**
   问题：语义模型字段多、嵌套深，直接解析大 JSON 召回既慢又可能越权。
   机制：把「可检索的事实」抽成扁平索引表，复合索引命中，权限/多语/层级/类别在检索层一次完成。
   落点：`ida_semantic_field_search` + 检索服务，支撑 ChatBI/DataAgent 的模型与字段召回。

2. **字段语义约束前置（场景建模）**
   问题：同一字段在筛选、聚合、公式里用法不同，不约束就会运行时报错或静默算错。
   机制：显式声明字段可用场景，不支持场景直接不可选，把错误从运行时提前到设计态。
   落点：10 类 `SceneType` + 嵌套/父级继承 + 公式校验。

3. **场景化权限代理（上下文标记 + 引擎层合并）**
   问题：Agent 与报表共用同一套语义模型，但权限策略可能不同，改模型会影响报表。
   机制：用请求来源标记区分场景，单独配置权限，在引擎层合并而不改原模型、不污染缓存。
   落点：`requestSource=DATA_AGENT`、`CUSTOM`/`FOLLOW_REPORT`。

4. **血缘指纹共享（幂等同步 + 复用）**
   问题：多个智能体引用同一字段时，成员值重复抽取、重复灌向量库，且换血缘要重新同步。
   机制：按租户+血缘哈希生成 `fpk`，相同指纹共用一套成员值；状态机 + Redis 标记防重复。
   落点：`getHashBySynFrom` / `getHashByDetailInfo` / `noNeedExecSync`。

5. **产品化状态建模（逻辑关联 + 显式状态机）**
   问题：会话、订阅、分享、知识要跨服务演进，又要有明确生命周期。
   机制：`ref_id + tenant` 逻辑关联不建外键，状态机显式化，JSON 承载扩展字段。
   落点：DataMaster 8 组表；代价是删除/级联/孤儿靠 service 编排（已知风险）。

6. **知识分层供给（永久规则 + 按需召回）**
   问题：业务口径（如默认期间）和企业事实（如某客户叫法）需要的供给方式不同。
   机制：补充提示词永久生效不召回，知识文件按语义召回再二次精排。
   落点：`getBusinessKnowledge` → `ragDataQuery` → `chooseKnow`。

---

## 8. 关键设计决策

| 备选 | 取舍 | 风险 | 验证 |
|---|---|---|---|
| 字段召回：ES/向量 vs 关系表 | 选关系表：权限可进 `where`、可与主数据同事务、结构化精确匹配 | 向量检索缺位，语义模糊匹配能力弱 | 检索接口 + 权限单测；向量可作后续补充 |
| 建外键 vs 逻辑关联 | 不建外键：跨服务/跨版本演进更灵活 | 删除/级联/孤儿要 service 编排，存在 orphan 风险 | 已核实根模型/会话/订阅删除未级联 |
| 消息序号：自增/唯一索引/Redis 锁 | Redis 锁 + max+1：失败率低、逻辑直白 | 锁超时可能撞号 | 需唯一索引兜底（列为改进项） |
| 业务知识：全量入上下文 vs 召回精排 | 召回 + 二次精排：控窗口、防噪音 | 多一次轻量模型调用 | `CHAT_BI_KNOW_CHOICE` 提示词 |
| 成员值：按字段存 vs 按血缘指纹复用 | 指纹复用：向量库只存一份 | 血缘信息变化即换 key | `noNeedExecSync` 状态机 + 5 万上限 |
| 订阅：调度中心 cron vs MQ 延时消息 | 选调度中心：语义是周期重放，需按订阅人身份执行 | 远程调度与本地事务分离 | `ScheduleBase.taskId` = 本地订阅 id |

---

## 9. 量化与验证（含待测）

- **功能覆盖（可验证）**：7 个仓库、143 个需求/缺陷单、YonData 后端 165 个 Java 文件、DataAgent 45 接口、8 组 DataMaster 表、16 个 YonData 技能。
- **字段检索效果**：待测——没有线上召回时延/命中率的基线对比数据；建议后续对大规模模型做检索时延对比（检索表命中 vs 全量解析）。
- **成员值同步收益**：待测——向量库存储节省（按指纹复用）可从同步记录条数推导，但没有线上度量。
- **技能规范**：50 个顶层技能全部通过校验（24 个失败修复），这是有据可查的工程结果。
- **问数诊断**：12 类诊断词条、结果核对脚本（元/万元、时间边界、COUNT DISTINCT）覆盖"结果不对/慢"两类问题，可验证。
