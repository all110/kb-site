# ChatBI 功能小文档 07：问数候选链路（gransplit / insight / news）

> 模块位置：`chatbi/.../chat/gransplit/`（35 文件）、`chat/insight/`（27 文件）、`chat/news/`（16 文件）
> 涉及文件：`gransplit/controller/GranularityChatBIController.java`、`gransplit/service/ChatBiDataFactory.java`、`gransplit/service/impl/ChatBiDataService.java`、`insight/resource/BIDataInsightResource.java`、`insight/resource/ChatBIDataInsightResource.java`、`news/controller/NewsFlashController.java`、`news/controller/NewsBoardsController.java`

---

## 1. 功能定义

问数候选链路是「自然语言 → 候选数据 → DSL/图表」的核心通道，分三块：

- **gransplit（细粒度拆技能）**：算法召回候选 → 大模型筛选 → 生成 DSL；
- **insight（洞察分析）**：归因分析、结论生成、洞察报告；
- **news（消息推送）**：快讯、看板消息推送、IM 发送。

## 2. 接口清单

### 2.1 gransplit（`/agent/chatBI/gran`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/setChatBiCache` | 基于生成 DSL 结构对结果加缓存 |
| POST | `/getCandidateMetaDto` | **从知识库获取候选元数据（算法召回）** |
| POST | `/getCandidates` | 获取候选数据（算法 + 大模型结合） |
| POST | `/getGenerateJson` | 大模型返回生成 DSL 依赖的 json 结构 |
| POST | `/getGenerateDsl` | 整合生成 DSL |
| POST | `/getChatBIChartInfo` | 查询已有看板/卡片 |
| POST | `/getSlotModelInfo` | 按提问返回算法召回数据 |
| POST | `/getChatBIData` | 按看板 ID 查询数据 |

### 2.2 insight（`/bi/insight`、`/chatbi/insight`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/insightByType` | 按类型洞察分析 |
| POST | `/insightConclusion` | 洞察结论生成 |
| POST | `/insightByPrompt` | 按提示词洞察 |
| POST | `/insightArea` | 区域洞察 |
| POST | `/checkMoreInsight` | 检查更多洞察 |
| POST | `/checkSyncAip` | 检查同步 AIP |
| POST | `/checkInsightState` | 检查洞察状态 |
| POST | `/dataCalcul` | 计算报表元数据 |
| POST | `/modelDataCalcul` | 模型数据计算 |

### 2.3 news（`/agent/chatBI/news`、`/agent/chatBI/boards`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/getNewsFlash` | 获取快讯 |
| POST | `/getReportNewsData` | 获取报表快讯数据 |
| POST | `/getYhtToken` | 获取 token |
| POST | `/getEnvInfo` | 获取环境信息 |
| POST | `/pushBoardsNews` | 推送看板消息 |

## 3. 核心实现

### 3.1 数据供给工厂（`ChatBiDataFactory`）

```java
public IChatBiDataService getChatBiDataService(ChatBIType type) {
    switch (type) {
        case CHATBIGENERATE:     return chatBiGenerateDataService;     // 生成图
        case CHATBIRECALLCHARTS: return chatBiCallAreaDataService;     // 召回图表/区域
        case CHATBIRECALLOBJECT: return chatBiCallReportDataService;   // 召回看板对象
        case CHATBIGRECALL:      return chatBiRecallDataService;       // 生成图召回
    }
}
```

### 3.2 数据供给服务（`ChatBiDataService`）关键方法

```java
- getDsl(ChatbiMatchDto)：基于匹配结果生成 DSL
- dataMatch(...)：数据匹配
- getCandidates(...)：候选数据
- getSlotClassificationResult(...)：意图分类（按操作类型）
- classifyData(...)：数据分类
- getCandidateMetaDto(...)：算法召回候选元数据
- filterNotInherit / slotTextFilter：槽位过滤
```

### 3.3 洞察分析（`insight`）

```java
// ChatBIDataInsightFactory / ChatBIDataInsightRpcServiceImpl
// - 归因/结论/区域洞察：基于模型数据 + 分析模板生成洞察
// - PrepareRecallInsight / PrepareGenerateInsight：召回与生成准备
// - SyncAipVo：同步到智能平台
```

## 4. 关键设计

1. **策略工厂**：按 ChatBIType 路由到不同数据供给实现，新增场景不改主流程；
2. **算法召回 + 大模型筛选两级**：先算法召回候选，再大模型筛选唯一候选，最后生成 DSL；
3. **缓存**：基于生成 DSL 结构对结果加缓存，算法上下文加缓存；
4. **洞察与问数解耦**：洞察独立于问数链路，通过 AIP 同步。

## 5. 来源

- 代码：`chatbi/.../chat/gransplit/*`、`chat/insight/*`、`chat/news/*`
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md` 4.5（引导推荐、思考&审查）
- 知识库：`knowledge/codebase/智能分析/智能分析公共/*`
