# ChatBI 模块详解（代码与功能全解）

> **代码位置**：`repos/iuap-data-analytic/chatbi/src/main/java/com/diwork/intelliv/workbench/chat/`
> **模块规模**：约 700 个 Java 文件，9 个顶层包：`agent`(123)、`data`(257)、`yondata`(174)、`bi`(30)、`gransplit`(35)、`insight`(27)、`news`(16)、`service`(8)、`sqltrfdsl`(24)。
> **模块定位**：ChatBI 是「智能问数 / 数据智能体」的后端实现模块，包含两条产品线：
> 1. **DataAgent（数据智能体）**：`chat/data/agent/` —— 可配置、可发布的产品对象；
> 2. **YonData / DataMaster（AI 统一入口）**：`chat/yondata/` —— 会话、订阅、分享、知识、大模型配置、联网搜索、发布、预警。

---

## 一、模块总览

### 1.1 顶层包与职责

| 顶层包 | 文件数 | 职责 | 产品线 |
|---|---|---|---|
| `yondata` | 165 | DataMaster/YonData 后端：会话、消息、订阅、分享、知识、LLM/搜索配置、发布、websearch | YonData |
| `data/agent` | 257 | DataAgent 对象：设计态、保存、发布、业务知识、模型同步、候选召回、明细数据 | DataAgent |
| `agent/chatbi` | 123 | LLM 调用层：客户端、模型工厂、提示词模板、外部服务（生成图/搜索/模型鉴权） | 两者共用 |
| `gransplit` | 35 | 细粒度拆技能：算法召回、候选元数据、生成 DSL、大模型筛选 | 两者共用 |
| `insight` | 27 | 洞察分析：归因、结论生成、洞察报告 | 两者共用 |
| `news` | 16 | 消息推送：快讯、看板消息、IM 发送 | 两者共用 |
| `bi/chatbi` | 30 | 数据分析上下文：模型/数据/分析控制器 | 两者共用 |
| `service` | 8 | 公共服务：推送、设备、报表元数据 | 公共 |
| `sqltrfdsl` | 24 | SQL 转换 DSL：DSL 生成与转换 | 公共 |

### 1.2 模块依赖关系

```
前端 / Skill / 意图流
      │
      ▼
┌─────────────────────────────────────────────┐
│  gransplit（候选召回与 DSL 生成）              │
│   ├─ ChatBiDataFactory → ChatBiDataService   │
│   └─ ChatBIController（/agent/chatBI/gran）   │
└─────────────────────────────────────────────┘
      │ 算法召回 / LLM 筛选
      ▼
┌─────────────────────────────────────────────┐
│  agent/chatbi（LLM 调用层）                   │
│   ├─ VpaChatWithLLM / LlmClient              │
│   ├─ prompt/*（12+ 个提示词模板）              │
│   └─ out/service/*（生成图/搜索/模型鉴权）      │
└─────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────┐
│  yondata（DataMaster/YonData 持久化与产品）    │
│   ├─ conversation/message（会话）              │
│   ├─ subscription/*（订阅与调度）              │
│   ├─ share（分享）                            │
│   ├─ scope/scope-config/knowledge（知识）     │
│   ├─ llm-config/search-config/websearch      │
│   └─ publish/*（发布）                        │
└─────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────┐
│  data/agent（DataAgent 产品对象）             │
│   ├─ controller/DataAgentController（45 端点）│
│   ├─ service/impl/*（保存/发布/同步/召回）     │
│   └─ skill/（技能配置）                       │
└─────────────────────────────────────────────┘
```

---

## 二、功能模块清单（逐块小文档入口）

| # | 功能模块 | 小文档 | 核心代码 |
|---|---|---|---|
| 1 | 会话与消息 | [ChatBI-会话与消息.md](ChatBI-会话与消息.md) | `yondata/controller/YonDataConversationController`、`YonDataConversationMessageController` |
| 2 | 订阅与调度 | [ChatBI-订阅与调度.md](ChatBI-订阅与调度.md) | `yondata/subscription/*`（25 个文件） |
| 3 | 分享 | [ChatBI-分享.md](ChatBI-分享.md) | `yondata/controller/YonDataShareController`、`YonDataShareServiceImpl` |
| 4 | 知识管理与资源范围 | [ChatBI-知识与资源范围.md](ChatBI-知识与资源范围.md) | `yondata/scope/*`、`scope-config/*`、`knowledge/*`、`know/*` |
| 5 | 大模型与联网搜索 | [ChatBI-大模型与联网搜索.md](ChatBI-大模型与联网搜索.md) | `yondata/llm-config/*`、`search-config/*`、`websearch/*` |
| 6 | 数据智能体 DataAgent | [ChatBI-数据智能体.md](ChatBI-数据智能体.md) | `data/agent/*`（257 个文件） |
| 7 | 问数候选链路（gransplit/insight/news） | [ChatBI-问数链路.md](ChatBI-问数链路.md) | `gransplit/*`、`insight/*`、`news/*` |

> 每个小文档独立可读，均包含：功能定义、接口清单、核心实现、关键设计、来源。

---

## 三、关键源码索引（速查）

| 符号 | 位置 |
|---|---|
| YonData 会话控制器 | `yondata/controller/YonDataConversationController.java` |
| YonData 消息控制器 | `yondata/controller/YonDataConversationMessageController.java` |
| 订阅回调执行 | `yondata/subscription/service/impl/YonDataSubscriptionExecServiceImpl.java` |
| 订阅 chat 调用 | `yondata/subscription/service/YonDataChatExecutor.java` |
| 分享创建 | `yondata/service/impl/YonDataShareServiceImpl.java` |
| 资源范围计算 | `yondata/service/impl/YonDataScopeServiceImpl.java`（1641 行） |
| 大模型配置 | `yondata/controller/YonDataLlmConfigController.java` |
| 联网搜索执行 | `yondata/websearch/service/impl/WebSearchServiceImpl.java` |
| 搜索引擎工厂 | `yondata/websearch/service/searchengine/SearchEngineFactory.java` |
| 发布服务 | `yondata/publish/service/impl/YonDataPublishServiceImpl.java` |
| DataAgent 控制器 | `data/agent/controller/DataAgentController.java`（45 端点） |
| 数据供给 | `gransplit/service/impl/ChatBiDataService.java` |
| 算法工厂 | `gransplit/service/ChatBiDataFactory.java` |
| 洞察分析 | `insight/resource/ChatBIDataInsightResource.java` |
| LLM 调用 | `agent/chatbi/service/llm/VpaChatWithLLM.java`、`LlmClient.java` |

---

## 四、模块规模数据（已核实）

- `yondata` 包：165 个 Java 文件，其中 service 22、dto 29、subscription 25、publish 19、websearch 12、controller 10、domain 9、repository 9、knowledge 8、enums 6、file 5、env 4、filter 3、utils 4。
- `data/agent` 包：257 个 Java 文件，controller 2（DataAgentController 45 端点、DataAgentCleanController 8 端点）、service/impl 17 个服务类。
- 主要服务行数：`YonDataScopeServiceImpl` 1641、`YonDataKnowServiceImpl` 823、`YonDataSubscriptionServiceImpl` 510、`YonDataShareServiceImpl` 475、`YonDataConversationServiceImpl` 434、`YonDataLlmConfigServiceImpl` 357、`YonDataSubscriptionMessageServiceImpl` 339、`YonDataConversationMessageServiceImpl` 270、`YonDataSearchConfigServiceImpl` 254、`YonDataSubscriptionExecServiceImpl` 242、`YonDataAgentServiceImpl` 238、`WebSearchServiceImpl` 138。
