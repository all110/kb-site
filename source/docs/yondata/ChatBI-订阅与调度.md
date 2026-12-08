# ChatBI 功能小文档 02：订阅与调度

> 模块位置：`chatbi/.../chat/yondata/subscription/`（25 个文件）
> 涉及文件：`controller/YonDataSubscriptionController.java`、`controller/YonDataSubscriptionMessageController.java`、`service/impl/YonDataSubscriptionServiceImpl.java`（510 行）、`service/impl/YonDataSubscriptionExecServiceImpl.java`（242 行）、`service/impl/YonDataSubscriptionMessageServiceImpl.java`（339 行）、`service/YonDataChatExecutor.java`、`service/impl/SubscriptionSseEventListener.java`、`constant/SubscriptionConstants.java`、`domain/YonDataSubscription.java`、`domain/YonDataSubscriptionMessage.java`

---

## 1. 功能定义

订阅 = **对话 + 调度**：把一次问数的完整上下文固化在订阅记录的 `define` 字段（完整 chat 请求体 JSON），用 cron 表达式周期性重放，重放结果落到订阅消息表并推送到消息中心。

**产品语义**（需求文档 4.8 原文）：「订阅就像给数据定了一个闹钟」——告别手动查数，重要信息定时送达。分个人订阅与共享订阅。

## 2. 接口清单

### 2.1 订阅接口（`/yondata/subscription`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建订阅任务 |
| POST | `/update` | 更新订阅任务 |
| DELETE | `/delete` | 删除订阅任务 |
| POST | `/batchDelete` | 批量删除订阅任务 |
| POST | `/switchActive` | 切换激活状态（停用删远程调度，激活重新注册） |
| POST | `/execute/{id}` | 立即执行订阅任务 |
| GET | `/get/{id}` | 根据 ID 查询订阅 |
| GET | `/list` | 查询当前租户所有订阅 |
| GET | `/list/my` | 查询当前用户订阅 |
| GET | `/list/ref/{refId}` | 按关联模型查询订阅 |

### 2.2 订阅消息接口（`/yondata/subscription-message`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建订阅消息 |
| POST | `/update` | 更新订阅消息 |
| DELETE | `/delete` | 删除订阅消息 |
| POST | `/batchDelete` | 批量删除订阅消息 |
| GET | `/get/{id}` | 查询订阅消息 |
| GET | `/list` | 查询当前租户所有订阅消息 |
| POST | `/listByCondition` | 按条件查询订阅消息列表 |
| GET | `/listByRefId` | 按订阅 ID 查询消息列表 |
| POST | `/read` | 标记已读 |
| POST | `/batchRead` | 批量标记已读 |
| GET | `/unreadCount` | 未读数统计 |

## 3. 核心实现

### 3.1 订阅执行（`YonDataSubscriptionExecServiceImpl#execute`）—— 被 scheduletask 反射调用

```java
// 入口：scheduletask 模块 ExtendServiceImpl.execYonDataSubscription 反射调用
public void execute(String taskId, String triggerId, ScheduleTriggerHistory history) {
    // 1. 加载订阅，拿到 subscriber + ytenantId
    YonDataSubscription sub = subscriptionService.loadEntity(taskId);
    if (sub == null) { history.setMessage("订阅不存在"); return; }

    // 2. 上下文策略（按 triggerId 区分）：
    //    - 立即执行（triggerId 为空串）：复用调用者 HTTP 上下文 token
    //    - 调度执行（triggerId 非空）：用订阅人身份生成 token
    String yhtToken = StringUtils.isEmpty(triggerId)
        ? YhtServiceUtil.getYhtAccessToken()              // 立即执行：调用者上下文
        : generateYhtToken(sub.getSubscriber(), sub.getYtenantId());  // 调度：订阅人身份

    // 3. 异步执行（chat 是 15min 级长任务，不阻塞调用线程）
    YmsExecutors.getYmsExecutor().submit(() -> {
        UserExecutors.executeAsInitialThread(yhtToken, () -> { doExecute(...); return null; }, false);
    });
}
```

### 3.2 实际业务执行（`doExecute`）—— 在订阅人上下文里

```java
// 1. 业务校验：active=1、startDate≤now≤endDate
//    过期 → bActive=0 保存 + 删除远程调度（避免调度服务持续触发无效任务）
// 2. 反序列化 define → YonDataChatRequest
// 3. 用 user_intent 覆盖 query（用户意图优先于 define 中的 query）
// 4. yonDataChatExecutor.executeChat(chatRequest, sub)  → events 数组
// 5. saveSubscriptionMessage：content=events JSON，metadata={triggerId,executeTime,eventCount,requestBody}
// 6. subscriptionService.updateLastExecuteDate(taskId, now)   ← 唯一回写的业务字段
// 失败：仍回写 last_execute_date（表示本次尝试执行过），错误由 scheduletask 写 history
```

### 3.3 chat 调用（`YonDataChatExecutor#executeChat`）

```java
// 调用 headless browser 的 chat 接口：
//   流式：/iuap-data-headlessbrowser/agent/chat（SSE）
//   非流式：/iuap-data-headlessbrowser/agent/chat/sync
// SubscriptionConstants.CHAT_MODE：0=sync / 1=stream
// 流程：
//   1. 刷新 yht_token（按 subscriber + ytenantId 生成）
//   2. 生成新 sessionId、清空 historyMessages、重置 lastEventId=-1
//   3. UserExecutors.executeAsInitialThread 恢复用户上下文
//   4. HTTP 调用 + 响应解析 → events 数组
```

### 3.4 订阅服务（`YonDataSubscriptionServiceImpl`）关键方法

```java
- createSubscription：校验必填 → define 来源（DTO 或缓存 dataMasterChatId）→ 保存 → 注册远程调度（失败回滚）
- deleteSubscription：先删远程调度（失败只记日志）→ 再删本地
- switchActive：停用删远程调度，激活重新注册
- updateLastExecuteDate：回写 last_execute_date
```

## 4. 关键设计

1. **本地订阅 id 兼任远程 `ScheduleBase.taskId`**：可追溯、实现简单；代价是远程调度与本地 DB 非同一事务，失败要补偿；
2. **用订阅人身份执行**：`subscriber + tenant` 生成 token 恢复上下文，保证共享订阅里每个人拿到自己权限内的数据；
3. **`last_execute_date` 成功/失败都回写**：只能判断「有没有跑过」，健康度要看订阅消息表；
4. **流式/非流式统一返回 `List<Object>`**：两种模式消费方一致；
5. **SSE 事件监听**（`SubscriptionSseEventListener`）：流式模式下订阅执行结果的 SSE 事件被收集后落库。

## 5. 来源

- 代码：`chatbi/.../yondata/subscription/*`（25 个文件）
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md` 4.8（订阅是什么/分类/页面原型/业务处理规则）
- 知识库：`knowledge/codebase/持久化实体与库表/DataMaster订阅和订阅消息/1.概览.md`
