# ChatBI 功能小文档 01：会话与消息

> 模块位置：`chatbi/src/main/java/com/diwork/intelliv/workbench/chat/yondata/`
> 涉及文件：`controller/YonDataConversationController.java`、`controller/YonDataConversationMessageController.java`、`service/impl/YonDataConversationServiceImpl.java`（434 行）、`service/impl/YonDataConversationMessageServiceImpl.java`（270 行）、`domain/YonDataConversation.java`、`domain/YonDataConversationMessage.java`

---

## 1. 功能定义

会话（Conversation）是 YonData 多轮问数的载体：一次会话包含多轮「用户提问 + 助手回答」。消息（Message）是会话中的单轮内容。会话来源有三种：标准对话、订阅触发的对话、数据专家触发的对话（`sourceId` 多态引用）。

## 2. 接口清单

### 2.1 会话接口（`/yondata/conversation`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建 AI 对话会话 |
| GET | `/get/{id}` | 根据 ID 查询会话 |
| GET | `/list` | 查询当前租户所有会话（按 lastMessageTime 倒序） |
| GET | `/list/pinned` | 查询置顶会话 |
| POST | `/updateTitle` | 更新会话标题 |
| POST | `/update` | 更新会话 |
| POST | `/pin` | 置顶会话 |
| POST | `/unpin` | 取消置顶 |
| DELETE | `/delete` | 删除会话 |
| DELETE | `/batchDelete` | 批量删除会话 |
| DELETE | `/deleteByMasterId` | 按根模型删除会话 |
| GET | `/list/device/{deviceId}` | 按设备查询会话 |
| GET | `/list/ref/{refId}` | 按关联模型查询会话 |
| GET | `/list/source/{sourceId}` | 按来源对象查询会话 |
| POST | `/createWithMessage` | 创建会话并同时写入首条消息 |
| GET | `/list/recentChatted` | 最近聊过的 YonData 列表 |

### 2.2 消息接口（`/yondata/message`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建消息（序号自动生成） |
| GET | `/get/{id}` | 查询消息 |
| GET | `/list/{refId}` | 按会话查询消息列表 |
| POST | `/update` | 更新消息 |
| POST | `/updateFeedback` | 更新消息反馈（点赞/点踩） |
| DELETE | `/delete` | 删除单条消息 |
| DELETE | `/deleteByRefId` | 按会话删除全部消息 |

## 3. 核心实现

### 3.1 会话创建（`createConversation`）

```java
// YonDataConversationServiceImpl#createConversation
- 从 DTO 拷贝属性到实体
- ytenantId = 当前登录租户（SecurityUtils.getCurrentTenantIdLogin()）
- pinned 默认 0；lastMessageTime = now
- 保存并转 DTO 返回
```

### 3.2 消息创建与序号生成（`createMessage`）

```java
// YonDataConversationMessageServiceImpl#createMessage
- 拷贝 DTO → 实体；ytenantId = 当前租户
- 序号逻辑：
  if (sequenceNo == null || sequenceNo == 0) {
      nextSeq = getNextSequenceNo(refId);   // Redis 锁 + 最大序号 + 1
  } else {
      sequenceNo = 前端传入值（前端优先）
  }
- 默认值：eContentType=0, tokenCount=0, eFeedbackType=0
- 保存 → conversationService.updateLastMessageTime(refId)
```

### 3.3 Redis 锁生成序号（`getNextSequenceNo`）

```java
// 锁 key：MSG_SEQ_LOCK_{ytenantId}_{refId}（按租户+会话粒度，不同会话互不影响）
YmsLock lock = redisLockUtil.getLock(lockKey);
try {
    redisLockUtil.tryLock(lock);                       // 获取失败抛异常
    Integer max = messageRepository.findMaxSequenceNoByRefIdAndYtenantId(refId, ytenantId);
    return (max == null) ? 1 : max + 1;                // 最大序号 + 1
} finally {
    redisLockUtil.unLock(lock);                        // 一定释放
}
```

> **为什么用 Redis 锁**：并发场景（用户连点、订阅与手工同时写同一会话）要保证会话内序号严格递增不乱序。锁粒度按「租户 + 会话」，不同会话互不影响。
> **薄弱点（面试可主动讲）**：锁超时后持锁线程未完成时，另一线程可能拿到锁算出相同序号——严格需要唯一索引 `(ytenant_id, ref_id, sequence_no)` 兜底。

### 3.4 最近聊过（`listRecentChattedYonDatas`）

```java
- 通过 SQL 查询去重的 sourceId，按最新会话时间倒序
- 再用 DataObjectRepository.findAllByIdIn 批量查对象
- 组装 YonDataFollowVO 返回
```

## 4. 关键设计

1. **排序靠 `last_message_time`**：会话头冗余最近消息时间，列表直接按它倒序，不用每次扫明细表；
2. **来源多态**：`sourceId` 在不同来源（订阅/分享/专家）下指向不同对象，不能画单一外键；
3. **租户隔离**：所有查询带 `ytenant_id`。

## 5. 来源

- 代码：`chatbi/.../yondata/controller/YonDataConversationController.java`、`YonDataConversationMessageController.java`
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md` 1.1（session 定义）、4.13（历史会话）
- 知识库：`knowledge/codebase/持久化实体与库表/DataMaster会话和消息/1.概览.md`
