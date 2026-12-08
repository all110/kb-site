# 接口详解：`/iuap-data-analytic/chatbi/data/agent/save` 与 Data Agent 全量接口

> 本文回答四个问题：
> 1. `POST /iuap-data-analytic/chatbi/data/agent/save` 是干什么的？
> 2. 为什么要「获取成员值」？成员值是什么、谁来取、取来干嘛？
> 3. 业务知识（Business Knowledge）怎么做、最终用在哪里？
> 4. 相关接口有哪些，各自职责是什么？
>
> **代码基准**：`iuap-data-analytic` 仓库 `chatbi` 模块，worktree 分支 `main`（当前主检出 `repos/iuap-data-analytic` 在 `onpremise-V3R6_...QP` 分支，不含 `chatbi` 模块，所以本文以 worktree 里的 `main` 为准）。
> **主路径**：[chatbi/.../chat/data/agent/](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/)（[DataAgentController.java](../../repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/data/agent/controller/DataAgentController.java)）
> **关键类**：`DataAgentController`（43 个端点）、`DataAgentService`（3051 行）、`AgentQueryService`、`SyncKnowServiceImpl`、`DataSetSyncService`、`DataBoardSyncService`、`DbFieldKnowService`、`FieldKnowService`。

---

## 一、先给结论

| 问题 | 一句话回答 |
|---|---|
| `/save` 是干嘛的 | **数据智能体设计态的「保存」总入口**：把前端设计器里配置的整个 `DataAgentModel`（数据模型/看板、字段、业务知识、技能、配置）序列化成 `define` JSON 落库，同步维护 `DataObject`、技能表、业务知识表、依赖关系，并在需要时触发知识与成员值的异步同步 |
| 为什么要获取成员值 | 因为**大模型要写对 SQL，必须知道维度字段里有哪些真实值**（省、产品类别、客户名）。成员值从业务库/枚举里抽出来，推进向量库（RAG），问数时按语义召回，作为「建表 SQL + 成员示例」喂给模型 |
| 业务知识用在哪 | **问数链路的召回阶段**：按用户问题去向量库检索业务知识片段 → 必要时再用大模型做一次「挑哪几篇」→ 拼进知识上下文 → 供意图识别和 SQL 生成使用；另有一份「补充提示词」是永久生效、不走召回的 |
| 相关接口有多少 | `DataAgentController` 共 **43 个**，按职责分 7 组（设计态、发布、知识同步、问数候选、订阅任务、明细数据、初始化/杂项） |

---

## 二、`/chatbi/data/agent/save` 详解

### 2.1 签名

```java
@ApiOperation(summary = "save", description = "保存 Data Agent 对象", tags = {"/chatbi"})
@RequestMapping(value = "/save", method = POST, produces = "application/json;charset=utf-8")
@IntellivPermission
public ResultVO save(@RequestBody String body)   // body 是 JSON 字符串，内部反序列化成 DataAgentDesignDto
```

> 注意：入参是 `String body` 而不是强类型对象，说明**前端传什么结构，后端就整体吃下来**——这是设计态「整对象保存」的典型做法，但也意味着契约靠 `DataAgentDesignDto` 的字段约束，没有编译期保护。

### 2.2 入参结构

```
DataAgentDesignDto
├── dataAgent : DataAgentModel        ← 核心，整个智能体定义
│   ├── id / name / desc / resourceId
│   ├── subType : AgentSubType        ← DATAAGENT / YONDATA / ANALYSIS_AGENT
│   ├── config  : AgentConfig         ← 多轮、默认意图流、召回条数、简介
│   ├── modelList : List<AgentData>   ← 数据模型 / 看板（多态）
│   │   ├── AgentDataSet（模型）：fields、datasource、objCode、completeSql、dsVersion、modelParams
│   │   └── AgentDataBoard（看板）：type ∈ QUERY/ANALYSIS/MAGNET/BIGSCREEN/MBANALYSIS
│   ├── business : AgentBusiness      ← 业务知识
│   │   ├── prompt / customPrompt     ← 补充提示词（永久生效，不走向量召回）
│   │   ├── insightPrompt / customInsightPrompt
│   │   ├── relation : List<AgentRelation>   ← 模型关联关系
│   │   ├── businessItems : List<AgentBusinessItem>  ← 上传的知识文件
│   │   └── synonyms : List<AgentSynonyms>   ← 同义词
│   ├── skill : AgentSkill            ← 技能开关（洞察/归因/预测/报告/订阅/自定义技能）
│   └── cleanConfig : AgentClean      ← 数据迁移配置
├── dirid : String（默认 "root"）      ← 所在文件夹
└── ts : Long                          ← 乐观锁时间戳
```

`AgentField` 是成员值链路的抓手，关键字段：

| 字段 | 含义 | 与成员值的关系 |
|---|---|---|
| `enable` | 是否同步 | 只有 `true` 才参与成员同步 |
| `syncFrom : AgentSynFrom` | 同步成员来源设置 | 决定成员值从哪抽 |
| `fpk` | 与该字段成员值关联的 `filter_p_key` | **同一个 fpk 共用一套成员值** |
| `disableSync` | 禁止同步成员值 | 指标库字段常用 |
| `dimensionSet` | 维度关联信息（特征/动态档案） | 影响成员来源解析 |

`AgentSynFrom`（成员来源）四种形态：

| `extractType` | 其他字段 | 含义 |
|---|---|---|
| `0` | `dsId` + `dsSchema` + `tableName` + `extractCol`（或 `colFunc`） | 从数据库表抽 |
| `1` | `enumValue` | 直接给枚举值（逗号分隔） |
| 任意 | `fullName` | 走业务对象取枚举档案（含多语翻译） |
| — | `increaseFld` | 增量字段，用于增量同步 |

### 2.3 主流程（`DataAgentService#save`）

按代码顺序，共 9 步：

| # | 步骤 | 关键动作 | 失败处理 |
|---|---|---|---|
| 1 | **参数校验** | body 非空、能反序列化、`dataAgent` 非空、`name` 非空 | 抛 `IntelliVException` |
| 2 | **判定新建/编辑** | `id` 为空即新建，生成 UUID；否则读 `DataObject` | — |
| 3 | **编辑权限校验** | 编辑态调 `checkEditAuth(dataObject)` | 无权限抛异常（`ChartPluginService.updateChartPlugin.auth`） |
| 4 | **系统预置对象识别** | `checkTenantCustom`：对象属于 `SYS_TENANT_ID` 而当前租户不是 → 这是「业务租户改预置对象」 | 走自定义分支 |
| 5 | **目录租户校验** | `checkDirTenantId`：前端传的 `dirid` 必须属于本租户 | 不匹配抛错 |
| 6 | **并发保护** | `checkLockThis(id)` 上 Redis 锁 → 再校验 `ts`（**先锁后校验，避免 TOCTOU**） | `finally` 里解锁 |
| 7 | **重名校验** | `checkRepeatDataAgentName` | 抛错 |
| 8 | **事务内落库** | `saveInTransaction(...)`：见下表 | `@Transactional(rollbackFor = Exception.class)` |
| 9 | **事务外补动作** | 已发布的智能体同步内容到 Agent Center（`syncPublishedAgentSave`）；组装返回 `AgentSaveResult`（id、ts、数智员工运行时配置、staffId） | — |

`saveInTransaction` 内部（这是「为什么保存一个对象会牵动那么多表」的答案）：

```
saveInTransaction
├── 新建分支
│   ├── handleObjectAttr          初始化 DataObject 属性
│   ├── setCreateInfo             审计字段
│   ├── dealAssert                初始化断言权限
│   └── resetDataobjectAssert     按父目录重置对象权限
├── 编辑分支
│   ├── checkNameModified         名称是否改了（决定要不要推给已发布服务）
│   ├── setUpdateInfo
│   └── handleObjectName
├── saveSkills                    技能剥离出来单独存（避免 define 里塞大对象）
├── 存 DataAgent
│   ├── id/code = dataAgentModel.id
│   ├── define = JSON(整个 DataAgentModel)   ← 主存
│   └── ytenantId
├── if (!isCustom)
│   ├── dataObjectRepository.save
│   ├── ModelInfoType.dataobject.cleanCache
│   ├── asyncClearCache(按对象类型隔离)
│   └── saveDepRel            重建模型/数据源主依赖
├── if (已发布的 ANALYSIS_AGENT)
│   ├── 名称变了 → rpcDigitalService.publishVpaService
│   └── rpcStaffService.staffInstanceSave  同步数智员工配置
├── saveBusinessRela          业务知识关联（增/删/改，产出待删 RAG 实体）
├── syncDeleteModelKnowAndBusiness   异步删已移除的模型知识和 RAG
└── if (isCustomFirst) syncModelAndBusiness  首次租户自定义 → 异步全量同步模型与知识
```

### 2.4 三个值得注意的设计点

**① 「预置对象 + 租户自定义」的双写模型**
系统租户（`ytenantId = 0`）的预置智能体，业务租户改动时**不动原对象**：`extraceCustomModel` 抽出用户改的部分，存成一个独立的 `customModel` 行（同 `code`、不同 `id`、当前租户）。后续读取时按 `code` 查出多行，用 `DataAgentUtil.mergeDataAgentModel` 合并。

> **面试/排障价值**：这解释了一个常见困惑——为什么「同一个智能体在数据库里有两条记录」。不是脏数据，是预置 + 覆盖。

**② 技能单独存**
`saveSkills(dataAgentModel.getId(), dataAgentModel.getSkill(), ...)` 在序列化 `define` **之前**把技能剥离，存到 `ida_data_agent_skill*` 系列表。原因是技能里含 SKILL.md 全文、技能项明细，体积大，塞进 `define` 会让每次读取都拖慢。

**③ 保存是「同步落库 + 异步同步」**
落库在事务里同步完成，但知识/成员值同步是 `chatBIThreadPool.submit(...)` 异步的，异常只记日志。**所以保存成功 ≠ 知识同步成功**——同步状态要看 `ida_data_agent_sync_filter` / `ida_data_agent_sync_result`。

---

## 三、为什么要「获取成员值」

### 3.1 成员值是什么

**成员值（Member Value）= 维度/筛选器字段的取值枚举。** 例如：

| 字段 | 成员值举例 |
|---|---|
| 省份 | 北京、上海、广东…… |
| 产品类别 | 台式机、笔记本、显示器…… |
| 客户 | 某某集团、某某科技…… |
| 单据状态 | 待审、已审、驳回 |

对应 DTO 是 `AgentFilterValue`：`fileName`（名称）、`attachmentContent`（完整内容，多值用 `&&` 拼接）、`id`。知识图谱侧的节点类型是 `dim_value`（维度成员）/ `filter_value`（筛选器成员）。

### 3.2 为什么必须取：三个刚需

**① 大模型要写对 `WHERE` 条件，就得知道真实值长什么样**

用户问「华东区上季度毛利」，模型要生成 `where region in ('上海','江苏','浙江')`。如果它不知道 region 字段里实际存的是「华东大区」「华东区域」还是「华东」，就只能瞎猜——**这是 NL2SQL 最常见的错误来源之一**。

所以在候选数据返回给模型时，会带上 `AgentSqlInfo.memberInfo`：

```
AgentSqlInfo                                  // 生成图信息，转成建表 SQL 便于模型写 SQL
├── member_info : Map<表名, Map<字段名, AgentMemberInfo>>
│   └── AgentMemberInfo
│       ├── enum_values   ← 成员值示例列表（就是这里！）
│       ├── description
│       ├── date_format
│       └── data_format
├── table_info  : List<String>                // 建表 SQL
├── ds_version  : Map<dbType, Map<version, [tableId]>>
└── model_params
```

**② 用户问的是「自然语言」，模型要找的是「数据值」——中间靠语义检索**

用户说「卖得最好的电脑」，数据里存的是「笔记本」。把成员值推进向量库，就能做**值级别的语义匹配**：问题里的词 ↔ 成员值的向量相似度。这就是 `iuap_aip_ps_esindex_common_v2` 这个 ES 索引在做的事。

**③ 筛选器成员要给前端做下拉/搜索**

`POST /getFilterValue` 就是给前端用的：传入 `filterPKey` + 关键词 + 分页，去 ES 查成员值列表。前端在设计态配筛选器时，要能搜索和选值。

### 3.3 成员值从哪来（`AgentSynFrom` 四种来源）

| 来源 | 代码路径 | 说明 |
|---|---|---|
| **数据库表** | `DbFieldKnowService#syncMember` | 用 `EngineExecInfoDTO` 拿 `TableDescriptor`，按 `extractCol` / `colFunc` 抽列，分页 500（`RAG_DATA_PAGE_SIZE`） |
| **枚举值** | `AgentSynFrom.extractType=1` + `enumValue` | 直接配置逗号分隔的枚举 |
| **业务对象枚举档案** | `DbFieldKnowService` 中 `fullName` 分支 | 调 `getEnumList(fullName)` 拿**全语种**的枚举值，逐语种同步 |
| **接口类** | `RestFieldKnowService#syncMember` | 第三方接口取成员（如 EPM：`/bp/v10/members`、`/bcs/v10/members`） |

### 3.4 `fpk`：成员值复用的关键设计

**`fpk`（filter_p_key）是按「血缘」算出来的 SHA256 值，不是随机 id。**

`DbFieldKnowService#getHashBySynFrom` 的拼接规则：

```
extractType=1（枚举）  → SHA256(tenantId + enumValue)
fullName 非空（业务对象）→ SHA256(tenantId + fullName)
数据库来源            → SHA256(tenantId + dsId + dsSchema + tableName + extractCol + colFunc + increaseFld)
```

看板筛选器走另一套（`DataBoardSyncService#getHashByDetailInfo`）：

```
数据库来源  → SHA256(tenantId + dataSourceId + tableName + fieldName [+ "-boardFilter-" 若显示字段≠关联字段])
系统参照    → SHA256(tenantId + domainKey + from + refercode + relFld)
日期类型筛选器 → 直接返回 ""（不同步）
```

**这意味着什么**：

- **同一租户下，指向同一张表同一列的多个字段，算出的 fpk 相同 → 共用一套成员值。** 10 个智能体都用了「客户名称」字段，成员值只同步一次、在向量库只存一份。
- 换租户 fpk 就变 → 天然租户隔离。
- 上游血缘变了（换了数据源/表/列）fpk 就变 → 自动触发重新同步，旧的不再被引用。

DTO 注释原话就写着：「同步成员值时，根据租户 id、血缘信息、过滤条件生成，如果信息一致则会共用一套成员值」。

### 3.5 同步的并发控制与限制

| 机制 | 代码位置 | 说明 |
|---|---|---|
| **Redis 30 分钟锁** | `redisTemplate.opsForValue().set(tenantId + "_" + fpk, "1", 30, MINUTES)` | 同一 fpk 30 分钟内只同步一次 |
| **状态机去重** | `AgentDataSyncService#noNeedExecSync` | 见下 |
| **异步线程池** | `dataAgentThreadPool.submit(...)` | 保存不阻塞 |
| **单 fpk 上限 5 万** | `DataAgentUtil.SYNC_MEMBER_MAX_SIZE = 50000` | 超过截断 |
| **单值长度上限 100** | `SYNC_MEMBER_LENGTH_MIX = 100` | 超长值丢弃 |
| **ES 单页上限 1 万** | `ES_VALUE_QUERY_PAGE_SIZE = 10000` | 查询分页保护 |
| **增量** | `syncFilter.increaseValue` / `increaseFld` | 有增量字段时只抽增量 |

`noNeedExecSync` 的判定逻辑（这是成员值同步的核心开关）：

```
fpk 为空                           → 不同步
当前租户下没有该 fpk 的记录         → 建一条 SYNCING 记录，同步
存在 SUCCESS(2) 记录
  ├── 就是当前 agent 的            → 重置为 SYNCING，重新同步
  ├── 属于别的 agent
  │   ├── forceUpdate=true        → 重置为 SYNCING，同步
  │   └── forceUpdate=false       → 置为 NOT_SYNC，**复用不重同步**
存在 FAIL(3) 记录                  → 置为 SYNCING，重试
```

> **这就是「成员值共用」的落地机制**：第二个智能体引用同一字段时，`forceUpdate=false` 直接复用已有成员值，不重复拉库、不重复灌向量库。

### 3.6 成员值最终去了哪

```
业务库/枚举
   ↓ 抽取（DbFieldKnowService / RestFieldKnowService）
成员值列表 List<Object>
   ↓ syncFieldMemberKnow（SyncKnowServiceImpl）
RAG 实体（RagDataEntity）
   ├── id = SHA256(fpk + "@@" + 成员值文件名) [+ "_" + langCode]
   ├── 节点类型 KgNodeType.dim_value
   ├── 目录 pathIds（queryRagDirIdByFpk → .../values）
   └── 多语：逐语种同步，id 加语种后缀
   ↓ 推送
友智库 RAG（dsId=5 企业三方知识）
   ↓ ES 索引
iuap_aip_ps_esindex_common_v2（its_attr_5 = fpk，its_attr_3 = dim_value/filter_value）
   ↓ 查询
/getFilterValue（前端下拉） + 问数候选召回（AgentQueryValue → AgentMemberInfo.enum_values）
```

`QUERY_FILTER_VALUE_DSL` 这个查询模板就是按 `its_attr_5 = filterPKey` + `ytenant_id` + `its_attr_3 in (dim_value, filter_value)` 来查的。

---

## 四、业务知识用在哪

### 4.1 业务知识有两类，用途完全不同

| 类型 | 字段 | 是否走向量召回 | 何时生效 | 典型内容 |
|---|---|---|---|---|
| **补充提示词** | `business.prompt` / `customPrompt` | ❌ 不走 | **每次必带**，永久生效 | 「查询财务科目余额时，期间筛选器默认本期；未指定账簿时默认主账簿」 |
| **洞察分析模板** | `business.insightPrompt` / `customInsightPrompt` | ❌ | 归因/洞察场景 | 分析框架、输出结构 |
| **知识文件** | `business.businessItems[].fileId/filePath` | ✅ | 按问题语义召回 | 制度文档、口径说明、业务规则、历史案例 |
| **同义词** | `business.synonyms` | ❌ | 每次必带 | 「销售额 = 收入 = 营业收入」 |
| **模型关联关系** | `business.relation` | ❌ | 召回时作为提示 | 模型之间怎么 JOIN |

`AgentBusiness#getFullPrompt()` 的实现很直白——就是拼接：

```java
return defaultString(prompt) + defaultString(customPrompt);
```

即**系统预置提示词 + 租户自定义提示词，直接字符串相连**。这解释了为什么「租户改预置智能体」不会覆盖原提示词，而是在后面追加。

### 4.2 知识文件的上传与落库

```
POST /saveBusiness（multipart: file + extraInfo）
   ↓ SyncKnowServiceImpl#syncBusinessByFile
   ├── 计算目录链（queryRagDirIdByName，逐级建目录）
   ├── 记 AgentSyncRag（ragName = agentId，ragDirInfo = 目录映射 JSON）
   └── 推 RAG：RagDataEventType.ADD / UPDATE
```

同时 `ida_data_agent_business` 落一条记录：`agent_id`、`file_path`（RAG 目录）、`content`（longtext 文本）、`file_id`、`code`。

**注意 `saveBusinessRela` 的增删逻辑**：以 `fileId` 集合为基准做 diff——新的里没有的老记录删掉，并把被删的记录构造成 `RagDataEntity` 交给 `delRagData` 去删向量库。

### 4.3 问数时业务知识怎么被用（这是关键）

**阶段一：意图识别前，一次性取齐知识**

`AgentQueryService#getKnowledge`：

```
1. getSynonymsInfo(dataAgentModel)              ← 同义词（永久）
2. 判断是否可复用缓存
   ├── query == biChatDependDto.ragQuery        ← 同一个问题已召回过
   │   └── 直接用 biChatDependDto.knowledge     ← 不重复召回
   └── 否则
       └── syncKnowService.getBusinessKnowledge(dataAgentModel, query)
3. 拼接：synonymsInfo + businessInfo
```

`getBusinessKnowledge` 的实现（注意两个细节）：

```java
1. 查 ida_data_agent_business（按 tenant + agentId）
2. 为空 → 返回 ""
3. 取第一条非空 filePath，**只取最后一级目录**
   // 召回时只需要传最后一级目录
   catId = catId.substring(catId.lastIndexOf("/") + 1)
4. ragDataQuery(query, [catId], topN=10, fullPrompt)
```

**阶段二：向量召回 + 大模型二次挑选**

`ragDataQuery` 调友智库（`AIP_PS_DOMAIN = "domain.iuap-aip-ps"` 是配置项 key，`RAG_DATA_QUERY = "/intellis/common/retrieve"`）：

```json
POST {AIP_PS_DOMAIN}{/intellis/common/retrieve}
{
  "query": "用户问题",
  "config": { "topN": 10 },
  "scopes": [{
    "dsId": "5",                              // 5 = 企业三方知识（RAG）
    "topDomainId": "2255983068977561606",     // DataAgent 知识根域
    "catIds": ["<该智能体的最后一级目录>"]
  }]
}
```

返回后有个**二次筛选**（`chooseKnow`）——这一步很值得讲：

```java
若返回条数 <= 1  → 直接用 context，不调模型
若返回多条      → fetchKnow 转成 JSON 候选，交给大模型
                    PromptType.CHAT_BI_KNOW_CHOICE
                    让模型返回「哪几个 id 真正相关」
                  → 按 id 过滤，拼成 "相关文档有：\n#####标题#####\n片段\n---"
```

**为什么要二次筛选**：向量召回只保证「语义接近」，不保证「真的有用」。topN=10 里可能有 6 篇是同义反复或噪音，直接全塞进上下文会挤占窗口、干扰判断。用一次轻量模型调用做精排，成本低、收益明显。

**阶段三：拼进最终提示词**

`DataAgentUtil#getRagKnowledge`：

```java
return "用户提示词:" + userPrompt + "\n" + business;
```

也就是最终喂给模型的上下文 = **用户提示词 + 召回的业务知识**。而在 `getCandidateMetaReportDto` 里，这个拼接后的 `ragKnowledge` 还会被送去做算法召回（`getSlotClassificationResult`），即**业务知识同时参与召回和生成两个环节**。

### 4.4 一句话总结业务知识的作用

> 业务知识解决的是「**模型不懂这家企业的业务**」这个问题。
> 补充提示词管「口径和规则」（永久、必带）；知识文件管「这家企业的具体事实」（按需、语义召回）；同义词管「用户怎么说」。
> 三者共同作用在**召回 → 意图 → SQL 生成**这条链上，缺一样都会让模型猜。

---

## 五、相关接口全量清单（`DataAgentController`，43 个）

路径前缀：`/iuap-data-analytic/chatbi/data/agent`。另有 `DataAgentCleanController`，前缀 `/chatbi/data/agent/clean`（数据迁移清洗，本文不展开）。

### 5.1 设计态读写（6）

| 方法 | 路径 | 说明 | 关键点 |
|---|---|---|---|
| GET | `/design/{id}` | 打开设计态 | 聚合 `DataObject` + `DataAgentModel` + 路径权限 + 同步状态 + 多语 + 发布状态 + 运行时配置 |
| GET | `/design/api` | 设计态（API 版） | 供外部/开放平台调用，`id` 可选 |
| **POST** | **`/save`** | **保存（本文主角）** | 见第二章 |
| POST | `/convertToYonData` | DATAAGENT → YONDATA 子类型 | 升级不可逆，可先复制副本 |
| POST | `/updateStatus` | 改数智员工状态 | **仅支持 `ANALYSIS_AGENT`**；YONDATA 类型由 Agent Center 管状态；写 `ida_data_agent_service_rel.status` + `wb_data_object.agentServiceCode` |
| GET | `/model` | 取模型信息 | — |

### 5.2 发布（3）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/publish` | 首次发布：调智友发布服务 → 建数智员工 + 同步任务 → 写 `ida_data_agent_service_rel` → 清目录缓存 |
| GET | `/publishInfo/{id}` | 查发布信息（服务/应用/微服务/全员可见/状态） |
| GET | `/clearCacheEcLink` | 清理协同侧智能体页签缓存 |

### 5.3 运行时配置与知识（5）

| 方法 | 路径 | 说明 | 用途 |
|---|---|---|---|
| POST | `/getFlowAttr` | 取意图运行时所需**属性** | 智能体名、补充提示词、洞察模板、技能开关、多轮、默认意图流、简介；`needModelInfo=true` 时带全量模型信息（**不含成员值**） |
| POST | `/getFlowKnowledge` | 取意图运行时所需**知识** | `needBusiness` → 召回业务知识；`needRag` → 快速召回相关模型/看板（`quickAgentRagInfo`） |
| GET | `/getBusiness/{id}` | 取业务知识正文 | `getBusinessContent` |
| POST | `/saveBusiness` | 上传业务知识文件 | multipart `file` + `extraInfo`；走公共文件服务 + 推 RAG |
| POST | `/getLocaleMsg` | 多语翻译 | — |

### 5.4 同义词（3）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/downSynonymsTemplate` | 下载同义词模板 |
| POST | `/downSynonyms` | 导出同义词（含已有数据） |
| POST | `/parseSynonyms` | 上传解析同义词文件 |

### 5.5 知识同步与成员值（7）——**本节是「获取成员值」的接口层**

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/syncModel` | 触发模型/看板知识同步（全量） |
| POST | `/syncModelTask` | 数智员工的**定时同步任务**入口：从 header `X-Ipa-Rest-Params` 解 base64 → 取 `staffId` → 反查 agentId → `syncModel` |
| POST | `/dataModelSyncInfo` | 查模型同步信息 |
| POST | `/modelSyncBlood` | 取模型字段**血缘**（决定 fpk 的输入之一） |
| GET | `/getModelStatus/{id}` | 查模型同步状态与**百分比**（解析 `sync_result` JSON） |
| POST | `/getModelSyncErrorInfo` | 查同步错误详情（模型级 + filter 级，msg 截断 500 字符） |
| **POST** | **`/getFilterValue`** | **查维度/筛选器成员值**（走 ES，按 `filterPKey`） |

`/getFilterValue` 的细节，因为它最容易出问题：

```java
入参 AgentFilterValueDto
├── agentId
├── filterPKey      ← 必填，血缘算出来的 SHA256
├── sourceFields    ← 默认 "attachment_content"，可选加 fileName / id
├── keyword         ← 模糊搜索
├── pageIndex       ← 从 1 开始，必须 >= 1
├── pageSize        ← 必须 > 0，实际取 min(pageSize, 10000)
└── language        ← 多语过滤

流程
1. 参数校验（filterPKey 空 / pageIndex<1 / pageSize<=0 → 直接返回）
2. DataAgentUtil.getFilterValueDsl 拼 DSL
3. ES 查询 iuap_aip_ps_esindex_common_v2
4. keyword 为空时，额外查 ida_data_agent_sync_filter 拿 member_count 作为总数
```

`keyword` 的匹配策略（`getFilterValueDsl` 里，写得挺讲究）：

```
1. 按空格和标点（@ / , ! . - _ 及中文标点）切词
2. 每个词：小写 + 转义 → wildcard 匹配 attachment_content（分词字段）
   多个词之间是 must（都要命中）
3. 同时拼一条 attachment_content.raw 的 wildcard（不分词、保留大小写）
4. 两组之间 should + minimum_should_match=1
   → 效果：分词匹配 OR 原文匹配，任一命中即可
```

> 举例：`user@example.com` 切成 `[user, example.com]`，两个词都要出现在分词字段里，**或者**原文里出现完整串。这样既能搜「张三」这种简单词，也能搜带标点的完整值。

### 5.6 问数候选（5）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/getCandidateInfos` | **主入口**：按用户问题召回候选模型/看板 + 业务知识，返回给大模型用的候选知识。支持生成图/提图/提区域；全无权限时返回 `type="noAuth"` |
| POST | `/getCandidateResult` | 按大模型筛选结果组装最终候选数据 |
| POST | `/getCandidateInfoForSkill` | **给 Skill 用的版本**：返回 `relationShips` + `knowledge` + `model`（含 `sqlInfo.member_info`）+ `board` |
| POST | `/getLeadIn` | 取引导词（开场推荐 query） |
| POST | `/checkRelation` | 校验模型关联关系 |

`getCandidateInfos` 的完整链路（串起前面所有概念）：

```
用户问题
  ↓ getKnowledge                    同义词 + 业务知识召回（第四章）
  ↓ getCandidateMetaReportDto
    ├── getRagKnowledge             "用户提示词:" + prompt + "\n" + business
    ├── getSlotClassificationResult 算法召回（GENERATE / EXTRACT_ANALYSIS / EXTRACT_AREA）
    ├── getGenerateAsync            模型候选
    ├── getReportAsync              看板候选
    └── extractGlobalFitler         全局筛选器
  ↓ getCandidatesMetaReport
    └── transSqlInfo                建表 SQL + member_info（**成员值在这里进上下文**）
  ↓ CandidateInfo
```

### 5.7 明细数据（3）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/getDetailSql` | 取明细数据 SQL |
| POST | `/getDetailFields` | 取明细字段列表 |
| POST | `/getDetailData` | 取明细数据 |

### 5.8 订阅与消息（4）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/addTask` | 创建定时任务 |
| POST | `/sendImMessagge` | 推送**订阅**消息（注意后端就拼错了，双 g） |
| POST | `/sendImMsg` | 推送普通消息 |
| POST | `/init` | 预制数据智能体**开通回调**（部门侧调用，带 `id` + `serviceCode`） |

### 5.9 初始化与杂项（7）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/initKnow/{id}` | 初始化知识 |
| GET | `/getStaffInfo` | 取智能分析助理对应的员工信息 |
| GET | `/getDigitalList` | 取已发布且启用的智能体列表 |
| GET | `/getBoardInfo/{id}` | 取看板信息 |
| POST | `/getBoardInfo` | 取看板信息（API 版） |
| POST | `/createFileSource` | 创建文件数据源 |
| GET | `/getYonclawDigitalAvatarId` | 取数智身份 id（`agentType` = yonclaw / yondata） |

---

## 六、把四件事串起来：一次「保存」到底触发了什么

```
前端设计器点保存
   │
   ├─▶ POST /chatbi/data/agent/save  (body = DataAgentDesignDto)
   │     ├─ 校验 → 锁 → ts → 重名
   │     ├─ saveInTransaction（事务）
   │     │    ├─ ida_data_agent.define  = JSON(DataAgentModel)
   │     │    ├─ ida_data_agent_skill*  = 技能（剥离单独存）
   │     │    ├─ wb_data_object         = 通用对象 + 权限
   │     │    ├─ wb_depends_rel         = 模型/数据源依赖
   │     │    ├─ ida_data_agent_business = 业务知识关联（diff 增删）
   │     │    └─ 产出的待删 RagDataEntity
   │     └─ 异步
   │          ├─ syncDeleteModelKnowAndBusiness（删旧知识）
   │          └─ if 首次租户自定义：syncModelAndBusiness
   │                ├─ syncBusiness       业务知识推 RAG
   │                └─ syncModel          模型元数据 + **成员值**
   │                       ├─ DataSetSyncService  → DbFieldKnowService#syncMember
   │                       │     算 fpk → noNeedExecSync → 异步抽成员 → 推 RAG → ES
   │                       └─ DataBoardSyncService → 筛选器成员（日期类型跳过）
   │
   └─▶ 保存返回 AgentSaveResult（id / ts / digitalConfig / staffId）
         ※ 注意：此时成员值可能还在同步中
```

**问数时这些数据怎么被消费**：

```
POST /getCandidateInfos
   ├─ getKnowledge            → 业务知识（RAG 召回 + 大模型精排）
   ├─ getCandidateMetaReportDto → 算法召回模型/看板
   └─ transSqlInfo
        ├─ table_info   建表 SQL
        └─ member_info  字段成员值示例   ← 来自前面同步进 ES 的成员值
              ↓
         大模型据此生成 SQL
```

---

## 七、排障与风险提示（读代码时发现的实际边界）

| # | 现象/风险 | 依据 | 影响 |
|---|---|---|---|
| 1 | **保存成功 ≠ 知识同步成功** | 同步走 `chatBIThreadPool.submit`，异常只 `log.error` | 用户以为保存好了，实际成员值没同步，问数时模型拿不到枚举值 |
| 2 | **`member_count` 只在 keyword 为空时返回** | `getFilterValue` 中 `if (StringUtils.isBlank(keyword))` 才查 `sync_filter` | 带关键词搜索时前端拿不到总数，分页做不了 |
| 3 | **单 fpk 成员值上限 5 万，静默截断** | `SYNC_MEMBER_MAX_SIZE = 50000`，超出后 `break` | 大表维度成员值不全，模型可能查不到某些值；且无提示 |
| 4 | **成员值长度 > 100 直接丢弃** | `SYNC_MEMBER_LENGTH_MIX = 100` | 长文本类维度（如地址全称）会缺失 |
| 5 | **日期类型筛选器完全不同步成员值** | `getHashByDetailInfo` 中 `"DATE".equals(...) → return ""` | 设计上的取舍（日期值无枚举意义），但要知道 |
| 6 | **Redis 锁 30 分钟，锁过期后仍可能重复同步** | `set(key, "1", 30, MINUTES)` 是标记不是互斥锁 | 多实例并发时可能重复灌向量库（幂等靠 id = SHA256(fpk+"@@"+值) 兜底） |
| 7 | **`save` 入参是 String，无编译期契约** | `@RequestBody String body` | 前端字段名写错、结构变了，只有运行时才报错 |
| 8 | **`saveInTransaction` 里同步失败会整体回滚，但外部 RPC 已发出** | 事务内含 `rpcDigitalService.publishVpaService` / `rpcStaffService.staffInstanceSave` | 事务回滚后外部服务状态可能已变更，需对齐核对 |
| 9 | **两个拼写错误是历史遗留，不要「顺手修」** | `/sendImMessagge`（双 g）；`AgentSynFrom` 类名 | 改接口名是**破坏性变更**，前端已按此调用 |
| 10 | **`syncModelTask` 的 `staffId` 解析失败会静默返回** | `if (StringUtils.isBlank(staffId)) { log; return; }` | 任务看起来"跑了"但什么都没做，排查时容易漏 |

---

## 八、速查表

### 8.1 常量和枚举

| 名称 | 值 | 位置 |
|---|---|---|
| `RAG_DATASOURCE_ID` | `2255983068977561606` | `DataAgentUtil:86` |
| `RAG_DATASOURCE_ES_INDEX` | `iuap_aip_ps_esindex_common_v2` | `DataAgentUtil:96` |
| `VALUES_DIR_NAME` | `values` | `DataAgentUtil:167` |
| `SYNC_MEMBER_MAX_SIZE` | `50000` | `DataAgentUtil:200` |
| `SYNC_MEMBER_LENGTH_MIX` | `100` | `DataAgentUtil:215` |
| `RAG_DATA_PAGE_SIZE` | `500` | `DataAgentUtil:195` |
| `ES_VALUE_QUERY_PAGE_SIZE` | `10000` | `DataAgentUtil:210` |
| `QUERY_FILTER_VALUE_DSL` | ES DSL 模板 | `DataAgentUtil:182` |
| `SyncStatus` | 0 未同步 / 1 同步中 / 2 成功 / 3 失败 | `analytic-base/const-enums/.../SyncStatus.java` |

### 8.2 相关表

| 表 | 存什么 | 谁写 |
|---|---|---|
| `ida_data_agent` | 智能体定义 `define`（JSON） | `DataAgentService#saveInTransaction` |
| `ida_data_agent_business` | 业务知识文件（`content` longtext、`file_path` RAG 目录） | `saveBusinessRela`、`syncBusinessByFile` |
| `ida_data_agent_skill` / `_group` / `_item` / `_item_detail` | 技能配置（从 `define` 剥离） | `saveSkills` |
| `ida_data_agent_sync_filter` | 字段成员同步状态（`filter_p_key`、`member_count`） | `AgentDataSyncService#noNeedExecSync` |
| `ida_data_agent_sync_result` | 模型级同步结果（`sync_result` JSON） | `saveSyncResult` |
| `ida_data_agent_service_rel` | 发布关系（`staffId`、`serviceCode`、`status`） | `publish` |
| `wb_data_object` | 通用分析对象 + 权限 + 发布摘要 | `saveInTransaction` |
| `wb_depends_rel` | 模型/数据源依赖 | `saveDepRel` |

### 8.3 `fpk` 计算规则速查

| 来源 | 拼接输入（SHA256） |
|---|---|
| 字段-枚举 | `tenantId + enumValue` |
| 字段-业务对象枚举 | `tenantId + fullName` |
| 字段-数据库 | `tenantId + dsId + dsSchema? + tableName + extractCol? + colFunc? + increaseFld?` |
| 字段-数据库（带 sql 且字段名不含点） | `tenantId + dsId + sql + fieldCode` |
| 看板筛选器-数据库 | `tenantId + dataSourceId + tableName + fieldName`（显示字段≠关联字段时追加 `-boardFilter-`） |
| 看板筛选器-系统参照 | `tenantId + domainKey + from + refercode + relFld` |
| 日期类型筛选器 | 不生成（返回空串） |

---

## 九、一页纸回答（面试/评审时可照读）

> **`/chatbi/data/agent/save` 是数据智能体设计态的保存总入口。** 它接一个 JSON 字符串，里面是整个智能体定义：数据模型/看板、字段配置、业务知识、技能、运行时配置。落库逻辑分四块——整个定义序列化成 `define` 存 `ida_data_agent`，技能剥离出来单独存，通用对象和权限存 `wb_data_object`，模型依赖重建到 `wb_depends_rel`；业务知识走 diff 增删。整个写操作在一个事务里，外面套 Redis 锁 + ts 校验防并发。保存成功后，知识同步和成员值同步是**异步**的，所以「保存成功」不等于「知识就绪」。
>
> **为什么要获取成员值**：大模型要写对 `WHERE` 条件，必须知道维度字段里真实存的是什么值——是「华东」还是「华东大区」。所以设计态会把维度成员值抽出来，按血缘算出一个 `filter_p_key`（同一租户同一列共用一套），推进友智库 RAG 和 ES，问数时作为 `member_info.enum_values` 跟建表 SQL 一起喂给模型。同时前端筛选器下拉也靠它。
>
> **业务知识用在哪**：用两层。一层是「补充提示词 + 同义词」，永久生效、每次必带，管口径和叫法；另一层是「上传的知识文件」，按用户问题向量召回 topN=10，再用一次轻量模型做二次精排，最后拼成「用户提示词 + 相关知识」进入意图识别和 SQL 生成。两层的取舍很清楚：**规则不该召回，事实才该召回。**
