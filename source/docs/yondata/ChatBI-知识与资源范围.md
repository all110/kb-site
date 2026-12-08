# ChatBI 功能小文档 04：知识管理与资源范围

> 模块位置：`chatbi/.../chat/yondata/`
> 涉及文件：`controller/YonDataScopeController.java`、`controller/YonDataScopeConfigController.java`、`controller/YonDataKnowController.java`、`knowledge/controller/YonDataKnowledgeController.java`、`service/impl/YonDataScopeServiceImpl.java`（1641 行）、`service/impl/YonDataScopeConfigServiceImpl.java`（136 行）、`service/impl/YonDataKnowServiceImpl.java`（823 行）、`knowledge/service/impl/YonDataKnowledgeServiceImpl.java`（120 行）

---

## 1. 功能定义

知识管理分两层，必须分清：

| 层 | 指什么 | 落库 | 作用 |
|---|---|---|---|
| **数据来源（资源范围）** | 可被问数的资产：看板服务、看板对象、分析模型、指标、自定义数据源 | `ida_data_master_scope` + `scope_config` | 决定「AI 能看哪些数据」 |
| **业务知识** | 上传的制度文档、口径说明、业务规则，解析成文本作为上下文 | `ida_data_master_knowledge` | 决定「AI 懂不懂业务」 |

## 2. 接口清单

### 2.1 资源范围（`/yondata/scope`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/save` | 批量保存自定义资源范围（勾选/忽略，已有则更新，无则新增） |
| DELETE | `/delete` | 批量删除资源范围记录 |
| POST | `/compute` | **实时计算详细资源列表**（合并返回，按修改时间倒序） |
| POST | `/computeLite` | **实时计算轻量资源列表**（只返回对象 ID） |
| GET | `/listObjects` | 查询最近修改的资源对象列表（按修改时间倒序） |

### 2.2 资源范围开关（`/yondata/scope-config`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/save` | 保存/更新资源范围开关配置 |
| GET | `/get` | 获取资源范围开关配置 |
| GET | `/get/{refId}` | 获取资源范围开关配置（兼容旧版 URL） |

### 2.3 看板知识（`/yondata/know`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/searchBoard` | 搜索分析看板（已废弃） |
| POST | `/searchBoard/v2` | **搜索分析看板**（权限不足时 data 返回 message） |
| POST | `/getFilterCandidate` | 获取筛选器候选值 |
| POST | `/collectBoard` | 收集看板知识 |
| POST | `/collectSpecifyBoard/{anaId}` | 收集指定看板知识 |
| POST | `/stopCollectBoard` | 停止收集看板知识任务 |
| POST | `/enableCollectBoard` | 启用收集看板知识 |

### 2.4 自定义知识（`/yondata/knowledge`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/save` | 保存业务知识 |
| GET | `/list` | 知识列表 |
| POST | `/delete` | 批量删除知识 |

## 3. 核心实现

### 3.1 资源范围计算（`computeResources`）—— 1641 行服务核心

```java
// YonDataScopeServiceImpl#computeResources
// 1. 预解析 scopeTypes → ScopeTypeEnum 列表（过滤未知类型）
// 2. 查配置（configRepository.findByRefIdAndYtenantId；缺失用默认配置）
// 3. 批量预加载自定义范围（batchQueryCustomScopeSets）→ {type: [勾选集合, 忽略集合]}
// 4. 看板类型预加载：ServiceCacheUtils.getReportServices() → publishedIds/serviceNameMap/serviceTypeMap
// 5. 统一收集资源 ID（batchCollectAllResourceIds）：
//    看板对象批量收集 + 统一 batchAuth；指标库单独处理
// 6. 按请求顺序遍历 scopeType：
//    - 指标库（IINDEX_IDIMENSION）：computeMetricItems 直接从指标库接口取详情
//    - 其他：buildResourceItemsByScopeType 组装详情（含 ignored 标记的忽略记录）
// 7. sortByLastModifiedDate（空值排最后）→ 返回
```

**关键点**：
- `scope_config` 管分类开关（analysis_*/model_*/metric_*），`scope` 管用户勾选/忽略的覆盖；
- 忽略的记录也要返回（标记 ignored=true），供前端展示「我忽略了什么」；
- **语义模型（SEMANTIC）走 DataObject，指标库（IINDEX_IDIMENSION）单独走指标库接口**；
- 全程用 `EngineStopWatch` 打点耗时，输出每个阶段的耗时统计。

### 3.2 看板知识搜索（`searchBoardKnowV2`）—— 823 行服务

```java
// YonDataKnowServiceImpl
// - 按关键词搜索分析看板，支持分页；权限不足时 data 返回 message（v2 增强）
// - getFilterCandidate：获取筛选器候选值
// - collectBoard / collectSpecifyBoard / stopCollectBoard / enableCollectBoard：
//   看板知识的收集任务（异步），收集到知识库供召回使用
```

### 3.3 业务知识（`YonDataKnowledgeServiceImpl`，120 行）

```java
// - save：上传知识文本（know_type、know_title、know_content）
// - list：知识列表（只返回 id/标题/类型/创建时间，不返回正文）
// - delete：批量删除
// 注意：本表不负责 RAG/向量索引，索引由外部 owner 维护
```

## 4. 关键设计

1. **动态变量状态机**：默认按权限自动加载 → 手动移除任一条即整类降级为自定义 → 权限失效进回收站/恢复自动回显 → 「关闭并移除」切断回显链；
2. **scope 只存覆盖**：默认候选仍由开关、权限、对象/服务缓存计算，用户勾选/忽略作为覆盖合并；
3. **资源计算性能**：批量预加载 + 统一 batchAuth + dataObjectCache 复用，避免逐条查库；指标库走独立接口；
4. **知识搜索 v2 权限反馈**：权限不足时返回 message 而非空结果，前端可提示引导授权。

## 5. 来源

- 代码：`chatbi/.../yondata/service/impl/YonDataScopeServiceImpl.java`、`YonDataKnowServiceImpl.java`、`YonDataKnowledgeServiceImpl.java`
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md` 4.6（知识管理：数据来源五类、动态变量三态、业务知识上传）
- 知识库：`knowledge/codebase/持久化实体与库表/DataMaster自定义知识/1.概览.md`、`DataMaster资源范围和开关/1.概览.md`
