# ChatBI 功能小文档 05：大模型与联网搜索

> 模块位置：`chatbi/.../chat/yondata/`
> 涉及文件：`controller/YonDataLlmConfigController.java`、`controller/YonDataSearchConfigController.java`、`service/impl/YonDataLlmConfigServiceImpl.java`（357 行）、`service/impl/YonDataSearchConfigServiceImpl.java`（254 行）、`websearch/*`（12 个文件）

---

## 1. 功能定义

- **大模型配置**：YonData 对话使用的 LLM 服务商与模型配置（多服务商、多协议、默认模型唯一、启停/激活状态机）。
- **联网搜索配置**：联网搜索的服务商配置（Bocha/Zhipu/Metaso/Tavily 等），运行时按配置路由到具体搜索引擎。

## 2. 接口清单

### 2.1 大模型配置（`/yondata/llm-config`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建大模型配置 |
| GET | `/get/{id}` | 根据 ID 查询大模型配置 |
| GET | `/list/ref/{refId}` | 按关联模型查询大模型配置列表 |
| GET | `/list` | 查询当前租户所有大模型配置 |
| POST | `/update` | 更新大模型配置 |
| DELETE | `/delete` | 删除大模型配置 |
| POST | `/activate` | 激活配置（事务内关闭同 refId 其他 active 行） |
| POST | `/deactivate` | 停用配置 |
| POST | `/updateOpenStatus` | 更新开启状态 |
| GET | `/count` | 统计配置数 |

### 2.2 联网搜索配置（`/yondata/search-config`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建网络搜索配置 |
| GET | `/get/{id}` | 根据 ID 查询网络搜索配置 |
| GET | `/list/ref/{refId}` | 按关联模型查询网络搜索配置列表 |
| GET | `/list` | 查询当前租户所有网络搜索配置 |
| POST | `/update` | 更新网络搜索配置 |
| DELETE | `/delete` | 删除网络搜索配置 |
| DELETE | `/deleteAll` | 按关联模型删除所有配置 |
| GET | `/count` | 统计配置数 |

### 2.3 联网搜索执行（`/yondata/websearch`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/search` | 联网搜索（按 yonDataId 查配置 → 匹配默认服务商 → 工厂路由引擎） |

## 3. 核心实现

### 3.1 大模型配置激活（`YonDataLlmConfigServiceImpl`）

```java
// activate 在事务中：
//   1. 关闭同 refId 其它 active 行（active=0）
//   2. 当前行 active=1, open=1
// deactivate 只置 active=0；updateOpenStatus 只改 open
// 直接 update 成 active=1 不会像 activate 一样关闭其它行（容易出多条 active）
```

> **风险**：DDL 没有 unique，并发下「同模型唯一 active」靠业务/事务保证。

### 3.2 联网搜索执行（`WebSearchServiceImpl#search`）

```java
// 1. 按 yonDataId + 租户查 YonDataSearchConfig
// 2. 匹配 defaultProvider 获取服务商配置（YonDataSearchProviderDTO）
// 3. 从 provider.engine 取引擎代码 → SearchEngineFactory.getEngine(engine)
// 4. 引擎执行搜索，返回结构化结果
```

### 3.3 搜索引擎工厂（`SearchEngineFactory`）

```java
// Spring 自动注入所有 ISearchEngine 实现，按 engineCode 路由
// 新增引擎只需：实现 ISearchEngine + @Component，工厂自动收录
// engineCode 为空时返回默认引擎（zhipu）
```

### 3.4 内置引擎

| 引擎类 | engineCode | 说明 |
|---|---|---|
| `BochaSearchEngine` | bocha | 博查搜索 API |
| `ZhipuSearchEngine` | zhipu | 智谱 AI 搜索（默认） |
| `MetasoSearchEngine` | metaso | 秘塔 AI 搜索 |
| `TavilySearchEngine` | tavily | Tavily 搜索 API |

## 4. 关键设计

1. **多服务商抽象**：配置表存 `default_provider` + `provider_config_list` JSON，运行时按 defaultProvider 路由，新增服务商不改主流程；
2. **LLM 激活状态机**：active/open 分离，activate 事务保证唯一 active；
3. **模型切换语义**（产品层）：已发送 query 绑定旧模型，新会话用新模型；
4. **联网搜索参数**：include_date / result_count / compression_method / 黑白名单 都在配置表。

## 5. 来源

- 代码：`chatbi/.../yondata/controller/YonDataLlmConfigController.java`、`YonDataSearchConfigController.java`、`websearch/service/impl/WebSearchServiceImpl.java`、`websearch/service/searchengine/*`
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md` 4.3（大模型）、4.7（联网搜索）
- 知识库：`knowledge/codebase/持久化实体与库表/DataMaster模型能力配置/1.概览.md`
