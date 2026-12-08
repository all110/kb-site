# ChatBI 功能小文档 06：数据智能体 DataAgent

> 模块位置：`chatbi/.../chat/data/agent/`（257 个 Java 文件）
> 涉及文件：`controller/DataAgentController.java`（45 端点）、`controller/DataAgentCleanController.java`（8 端点）、`service/impl/DataAgentService.java`（3051 行）、`service/impl/AgentQueryService.java`、`service/impl/SyncKnowServiceImpl.java`、`service/impl/DbFieldKnowService.java`、`service/impl/FieldKnowService.java`、`service/impl/DataSetSyncService.java`、`service/impl/DataBoardSyncService.java`、`service/impl/AgentDataSyncService.java`、`utils/DataAgentUtil.java`

---

## 1. 功能定义

DataAgent 是「数据智能体」产品对象：可配置、可发布、可上架。设计态四页签：业务数据、业务知识、业务逻辑、基础设置。运行时通过 Skill/意图流消费其知识（模型元数据、成员值、业务知识）。

## 2. 接口清单（`/chatbi/data/agent`，45 端点）

### 2.1 设计态读写

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/design/{id}` | 打开设计态 |
| GET | `/design/api` | 设计态（API 版） |
| POST | `/save` | **保存（整对象）** |
| POST | `/convertToYonData` | DATAAGENT → YONDATA 子类型 |
| POST | `/updateStatus` | 修改数智员工状态（仅 ANALYSIS_AGENT） |
| GET | `/model` | 模型信息 |

### 2.2 发布

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/publish` | 首次发布（智友发布服务 + 建数智员工 + 同步任务） |
| GET | `/publishInfo/{id}` | 查发布信息 |
| GET | `/clearCacheEcLink` | 清理协同侧缓存 |

### 2.3 运行时知识

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/getFlowAttr` | 意图运行时所需属性（提示词/技能/多轮/意图流） |
| POST | `/getFlowKnowledge` | 意图运行时所需知识（业务知识召回 + 模型快速召回） |
| GET | `/getBusiness/{id}` | 业务知识正文 |
| POST | `/saveBusiness` | 上传业务知识文件 |
| POST | `/getLocaleMsg` | 多语翻译 |

### 2.4 同义词

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/downSynonymsTemplate` | 下载同义词模板 |
| POST | `/downSynonyms` | 导出同义词 |
| POST | `/parseSynonyms` | 上传解析同义词 |

### 2.5 知识同步与成员值

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/syncModel` | 触发模型/看板知识同步 |
| POST | `/syncModelTask` | 数智员工定时同步任务入口 |
| POST | `/dataModelSyncInfo` | 模型同步信息 |
| POST | `/modelSyncBlood` | 模型字段血缘 |
| GET | `/getModelStatus/{id}` | 模型同步状态与百分比 |
| POST | `/getModelSyncErrorInfo` | 同步错误详情 |
| POST | `/getFilterValue` | **维度/筛选器成员值查询**（ES） |

### 2.6 问数候选

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/getCandidateInfos` | 候选数据 + 业务知识（主入口） |
| POST | `/getCandidateResult` | 按大模型筛选结果组装候选 |
| POST | `/getCandidateInfoForSkill` | **给 Skill 用的候选版本** |
| POST | `/getLeadIn` | 引导词 |
| POST | `/checkRelation` | 模型关联关系校验 |

### 2.7 明细数据

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/getDetailSql` | 明细数据 SQL |
| POST | `/getDetailFields` | 明细字段列表 |
| POST | `/getDetailData` | 明细数据 |

### 2.8 订阅消息与初始化

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/addTask` | 创建定时任务 |
| POST | `/sendImMessagge` | 推送订阅消息 |
| POST | `/sendImMsg` | 推送普通消息 |
| POST | `/init` | 预制数据智能体开通回调 |
| GET | `/initKnow/{id}` | 初始化知识 |
| GET | `/getStaffInfo` | 员工信息 |
| GET | `/getDigitalList` | 已发布且启用的智能体列表 |
| GET | `/getBoardInfo/{id}`、POST | 看板信息 |
| POST | `/createFileSource` | 创建文件数据源 |
| GET | `/getYonclawDigitalAvatarId` | 数智身份 id |

### 2.9 数据迁移清洗（`/chatbi/data/agent/clean`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/getIntegratedObjs` | 集成对象清单 |
| POST | `/getAgentFlow` | 流程步骤 |
| POST | `/saveAgentFlow` | 保存流程 |
| POST | `/getProcTableCreateSql` | 流程表建表 SQL |
| POST | `/getProcTable` | 流程表 |
| GET | `/getTripartiteModelInfo/{agentId}` | 三方模型信息 |
| POST | `/createFlow` | 创建流程 |

## 3. 核心实现

### 3.1 保存（`DataAgentService#save`）

```java
// 1. 参数校验（body 非空、dataAgent 非空、name 非空）
// 2. 新建：生成 UUID；编辑：checkEditAuth + checkTenantCustom（业务租户改预置对象）
// 3. checkDirTenantId（目录租户校验）+ checkLockThis（Redis 锁防并发）+ checkDataObjectTs
// 4. checkRepeatDataAgentName（重名校验）
// 5. saveInTransaction（事务）：
//    - 新建分支：handleObjectAttr/setCreateInfo/dealAssert/resetDataobjectAssert
//    - saveSkills（技能剥离单独存，避免 define 塞大对象）
//    - DataAgent.define = JSON(整个 DataAgentModel)
//    - if !isCustom: dataObjectRepository.save + 清缓存 + saveDepRel（重建依赖）
//    - if ANALYSIS_AGENT 已发布: 名称变更推 publishVpaService + staffInstanceSave
//    - saveBusinessRela（业务知识 diff 增删）
//    - syncDeleteModelKnowAndBusiness（异步删旧知识）
//    - if isCustomFirst: syncModelAndBusiness（异步全量同步）
// 6. 返回 AgentSaveResult（id/ts/digitalConfig/staffId）
```

### 3.2 成员值同步（`DbFieldKnowService#syncMember`）

```java
// 来源四种：数据库表抽列 / 枚举值 / 业务对象枚举档案（全语种）/ 第三方接口
// fpk = SHA256(tenantId + 血缘信息)
//  - 枚举：tenantId + enumValue
//  - 业务对象：tenantId + fullName
//  - 数据库：tenantId + dsId + schema + tableName + extractCol + colFunc + increaseFld
// 同一租户同一列 → 同一 fpk → 共用一套成员值（向量库只存一份）
// noNeedExecSync：状态机判定「别人同步过就复用」，forceUpdate=true 强制重同步
// 限制：单 fpk 5 万条、单值 100 字符、日期类型筛选器不同步
```

### 3.3 问数候选（`AgentQueryService#getCandidateInfos`）

```java
// 1. getKnowledge：同义词 + 业务知识召回
// 2. getCandidateMetaReportDto：算法召回（GENERATE/EXTRACT_ANALYSIS/EXTRACT_AREA）
// 3. getGenerateAsync / getReportAsync / extractGlobalFitler
// 4. transSqlInfo：建表 SQL + member_info（成员值进上下文）
// 5. 组装 CandidateInfo 返回
```

## 4. 关键设计

1. **整对象保存 + 技能剥离**：define 存配置，技能单独存（避免大对象拖慢读取）；
2. **预置对象 + 租户自定义双写**：业务租户改预置对象不动原对象，抽 customModel 独立存；
3. **成员值 fpk 血缘指纹**：共用一套成员值，换血缘自动重同步；
4. **保存成功 ≠ 知识就绪**：同步走线程池异步，异常只记日志，状态看 `ida_data_agent_sync_filter`/`_result`。

## 5. 来源

- 代码：`chatbi/.../chat/data/agent/*`（257 个文件）
- 需求文档：`现有文档/YonBIP数据平台-数据智能体构建详细需求文档-2026.md`
- 知识库：`knowledge/codebase/持久化实体与库表/DataAgent*`（根定义/技能配置/业务知识/同步状态/卡片）
