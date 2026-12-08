# YonData 整体技术架构图

> **代码基准**：`repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/yondata/`（当前 `daily` 分支，165 个 Java 文件，14 个包）。
> 配套文档：[ChatBI模块详解.md](ChatBI模块详解.md)（模块总览）、[ChatBI-会话与消息.md](ChatBI-会话与消息.md) 等 7 个功能小文档。
> 说明：以下所有分层、依赖、调用链均从代码核实，非推测；`alert` 模块存在于其他分支（worktree），当前 daily 分支不含。

---

## 一、整体架构图（Mermaid）

```mermaid
flowchart TB
    subgraph Client["客户端 / 前端"]
        UI["YonWork 客户端 / BIP Web"]
        Skill["Skill / 意图流"]
    end

    subgraph Web["接入层（REST Controller）"]
        C1["YonDataConversationController 会话"]
        C2["YonDataConversationMessageController 消息"]
        C3["YonDataSubscriptionController 订阅"]
        C4["YonDataSubscriptionMessageController 订阅消息"]
        C5["YonDataShareController 分享"]
        C6["YonDataScopeController 资源范围"]
        C7["YonDataScopeConfigController 范围开关"]
        C8["YonDataKnowController 看板知识"]
        C9["YonDataKnowledgeController 业务知识"]
        C10["YonDataLlmConfigController LLM配置"]
        C11["YonDataSearchConfigController 搜索配置"]
        C12["YonDataWebSearchController 联网搜索"]
        C13["YonDataPublishController 发布"]
        C14["YonDataServiceRelController 服务关系"]
        C15["YonDataFileController 文件"]
        C16["YonDataEnvController 环境"]
        C17["YonDataAgentController 模型"]
        C18["YonDataFollowController 关注"]
    end

    subgraph App["应用层（Service）"]
        S1["YonDataConversationServiceImpl"]
        S2["YonDataConversationMessageServiceImpl"]
        S3["YonDataSubscriptionServiceImpl"]
        S4["YonDataSubscriptionExecServiceImpl"]
        S5["YonDataChatExecutor"]
        S6["YonDataSubscriptionMessageServiceImpl"]
        S7["YonDataShareServiceImpl"]
        S8["YonDataScopeServiceImpl 1641行"]
        S9["YonDataScopeConfigServiceImpl"]
        S10["YonDataKnowServiceImpl 823行"]
        S11["YonDataKnowledgeServiceImpl"]
        S12["YonDataLlmConfigServiceImpl"]
        S13["YonDataSearchConfigServiceImpl"]
        S14["WebSearchServiceImpl"]
        S15["YonDataPublishServiceImpl"]
        S16["YonDataServiceRelServiceImpl"]
        S17["YonDataFileServiceImpl"]
        S18["EnvServiceImpl"]
        S19["YonDataAgentServiceImpl"]
        S20["YonDataFollowServiceImpl"]
    end

    subgraph Data["持久化层（Repository + Domain）"]
        R1["ida_data_master_agent 模型定义"]
        R2["ida_data_master_llm_config / search_config 模型能力"]
        R3["ida_data_master_conversation / _message 会话消息"]
        R4["ida_data_master_share 分享"]
        R5["ida_data_master_subscription / _message 订阅"]
        R6["ida_data_master_follow 关注"]
        R7["ida_data_master_knowledge 业务知识"]
        R8["ida_data_master_scope / scope_config 资源范围"]
        R9["ida_data_agent_* DataAgent 表组"]
    end

    subgraph Middleware["基础设施与中间件"]
        M1["Redis（消息序号锁）"]
        M2["scheduletask 调度中心（cron）"]
        M3["RAG / ES（友智库向量库）"]
        M4["搜索引擎 API（Bocha/Zhipu/Metaso/Tavily）"]
        M5["文件服务（公共文件）"]
    end

    subgraph External["外部系统（RPC/HTTP）"]
        E1["headlessbrowser chat（流式/非流式）"]
        E2["rpcVpaAgentCenterService（AgentCenter 发布）"]
        E3["数据平台资产（看板/语义模型/指标）"]
        E4["OauthTokenService（token 生成）"]
    end

    UI --> Web
    Skill --> Web

    Web --> App

    App --> Data

    S2 -. Redis 锁 .-> M1
    S3 -. 注册/删除远程调度 .-> M2
    S4 -. 被 scheduletask 反射调用 .-> M2
    S4 -. 订阅人身份 token .-> E4
    S4 -. chat 长调用 .-> E1
    S8 -. 看板服务缓存 .-> E3
    S10 -. 看板知识收集 .-> M3
    S14 -. 引擎路由 .-> M4
    S15 -. AgentCenter 发布 .-> E2
    S17 -. 上传 .-> M5
```

---

## 二、分层说明

### 2.1 接入层（17 个 Controller，路径前缀 `/yondata/`）

| Controller | 路径前缀 | 端点数 | 职责 |
|---|---|---|---|
| YonDataConversationController | `/yondata/conversation` | 15 | 会话 CRUD、置顶、最近聊过 |
| YonDataConversationMessageController | `/yondata/message` | 7 | 消息 CRUD、反馈 |
| YonDataSubscriptionController | `/yondata/subscription` | 8 | 订阅 CRUD、启停、立即执行 |
| YonDataSubscriptionMessageController | `/yondata/subscription-message` | 9 | 订阅消息、已读、未读数 |
| YonDataShareController | `/yondata/share` | 14 | 分享 CRUD、消息明细、按 code 查询 |
| YonDataScopeController | `/yondata/scope` | 5 | 资源范围保存/删除/计算 |
| YonDataScopeConfigController | `/yondata/scope-config` | 3 | 范围开关 |
| YonDataKnowController | `/yondata/know` | 7 | 看板知识搜索/收集 |
| YonDataKnowledgeController | `/yondata/knowledge` | 3 | 业务知识 |
| YonDataLlmConfigController | `/yondata/llm-config` | 8 | LLM 配置 |
| YonDataSearchConfigController | `/yondata/search-config` | 8 | 搜索配置 |
| YonDataWebSearchController | `/yondata/websearch` | 1 | 联网搜索执行 |
| YonDataPublishController | `/yondata/push` | 2 | 发布/取消发布 |
| YonDataServiceRelController | `/yondata/push/rel` | 3 | 服务关系 |
| YonDataFileController | `/yondata/file` | — | 文件上传 |
| YonDataEnvController | `/yondata/env` | — | 环境/用户信息 |
| YonDataAgentController | `/yondata/agent` | 6 | 模型 CRUD |
| YonDataFollowController | `/yondata/follow` | 5 | 关注 |

### 2.2 应用层（20 个 Service 实现）

核心服务与行数（已核实）：

| Service | 行数 | 核心职责 |
|---|---|---|
| YonDataScopeServiceImpl | 1641 | 资源范围计算（最重的服务） |
| YonDataKnowServiceImpl | 823 | 看板知识搜索与收集 |
| YonDataSubscriptionServiceImpl | 510 | 订阅 CRUD、调度注册 |
| YonDataShareServiceImpl | 475 | 分享 CRUD、长短链接 |
| YonDataConversationServiceImpl | 434 | 会话 CRUD、最近聊过 |
| YonDataLlmConfigServiceImpl | 357 | LLM 配置与激活状态机 |
| YonDataSubscriptionMessageServiceImpl | 339 | 订阅消息与已读 |
| YonDataConversationMessageServiceImpl | 270 | 消息 CRUD、Redis 锁序号 |
| YonDataSearchConfigServiceImpl | 254 | 搜索配置 |
| YonDataSubscriptionExecServiceImpl | 242 | **订阅回调执行（被调度反射调用）** |
| YonDataAgentServiceImpl | 238 | 模型 CRUD |
| YonDataFollowServiceImpl | 183 | 关注 |
| WebSearchServiceImpl | 138 | 联网搜索路由 |

### 2.3 持久化层（9 组核心表）

全部 `ref_id + ytenant_id` 逻辑关联、不建外键。见 [简历句详解-会话订阅知识闭环.md](简历句详解-会话订阅知识闭环.md) 第八节。

### 2.4 基础设施与外部依赖

| 依赖 | 用途 | 代码证据 |
|---|---|---|
| Redis | 消息序号分布式锁（key `MSG_SEQ_LOCK_{tenant}_{refId}`） | `YonDataConversationMessageServiceImpl#getNextSequenceNo` |
| scheduletask | 订阅远程调度（cron、taskId=订阅 id） | `YonDataSubscriptionExecServiceImpl#execute`、`buildScheduleBase` |
| headlessbrowser chat | 订阅执行时调用 chat（流式/非流式） | `YonDataChatExecutor#executeChat` |
| RAG / ES | 看板知识收集、成员值、业务知识召回 | `YonDataKnowServiceImpl`、`ServiceCacheUtils` |
| 搜索引擎 API | 联网搜索（bocha/zhipu/metaso/tavily） | `SearchEngineFactory` |
| AgentCenter RPC | 发布/取消发布 | `YonDataPublishServiceImpl#saveAndPublish`（`rpcVpaAgentCenterService`） |
| OauthTokenService | 按订阅人生成 token | `YonDataSubscriptionExecServiceImpl#generateYhtToken` |
| 文件服务 | 业务知识文件上传 | `YonDataFileServiceImpl` |

---

## 三、三条核心调用链

### 3.1 问数链路（用户 → 会话 → 知识 → 结果）

```
前端输入 query
  → YonDataConversationMessageController#create（写用户消息，Redis 锁序号）
  → YonDataKnowServiceImpl#searchBoardKnowV2（召回候选看板/字段）
  → YonDataScopeServiceImpl#computeResources（权限与资源范围过滤）
  → gransplit（算法召回 + 大模型筛选 + 生成 DSL）
  → 执行查询 → 结果写回 conversation_message（assistant 消息）
```

### 3.2 订阅链路（对话 → 调度 → 执行 → 消息）

```
对话式创建订阅
  → YonDataSubscriptionController#create
    → YonDataSubscriptionServiceImpl（define=完整chat请求体，保存，注册调度）
    → scheduletask 注册 cron（taskId=订阅id）
  → 周期触发：scheduletask → 反射调用 YonDataSubscriptionExecServiceImpl#execute
    → generateYhtToken(subscriber, tenant) 恢复订阅人上下文
    → YonDataChatExecutor#executeChat（调 headlessbrowser chat）
    → 落 YonDataSubscriptionMessage
    → 回写 last_execute_date
```

### 3.3 分享链路（问答 → 快照 → 链接 → 访问）

```
勾选问答对
  → YonDataShareController#create
    → YonDataShareServiceImpl#createShare（shareCode 唯一校验、messageIds→JSON、生成长短链接写 metadata）
  → 外部浏览器打开链接
    → getShareWithMessagesByShareCode（解析 messageIds → 按 id 查消息）
    → 以分享者权限渲染
  → 会话删除 → deleteSharesBySessionId（联动失效）
```

---

## 四、设计模式小结

1. **分层清晰**：Controller 薄、Service 承载业务、Repository 管持久化，符合典型 Spring 分层；
2. **逻辑关联 + 状态机**：所有子表 `ref_id + ytenant_id` 关联，状态（active/open/status/expire）显式建模；
3. **外部能力解耦**：chat 调用、调度、发布、搜索全部走外部接口/工厂，新增能力不改主流程；
4. **异步 + 幂等**：同步落库 + 异步同步（`chatBIThreadPool`）、Redis 锁防并发、状态机防重复执行。

---

## 五、来源

- 代码：`chatbi/src/main/java/com/diwork/intelliv/workbench/chat/yondata/`（当前 daily 分支，165 文件）
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md`
- 知识库：`knowledge/codebase/持久化实体与库表/DataMaster*/1.概览.md`
