# ChatBI 功能小文档 03：分享

> 模块位置：`chatbi/.../chat/yondata/`
> 涉及文件：`controller/YonDataShareController.java`、`service/impl/YonDataShareServiceImpl.java`（475 行）、`service/YonDataShareUrlBuilder.java`、`domain/YonDataShare.java`

---

## 1. 功能定义

分享 = **快照 + 权限代理**：用户勾选若干轮问答，生成一个全局唯一的分享链接；其他浏览器打开链接无需登录，**以分享者的数据权限**展示内容；支持有效期、密码保护、取消分享；会话删除时已分享链接联动失效。

## 2. 接口清单（`/yondata/share`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/create` | 创建分享记录（返回短链接） |
| GET | `/get/{id}` | 根据 ID 查询分享 |
| GET | `/getByCode/{shareCode}` | 根据分享码查询分享 |
| GET | `/list` | 查询当前租户所有分享 |
| GET | `/list/my` | 查询当前用户分享列表 |
| GET | `/list/ref/{refId}` | 按关联模型查询分享 |
| GET | `/list/session/{sessionId}` | 按会话查询分享 |
| POST | `/update` | 更新分享记录 |
| DELETE | `/delete` | 删除分享 |
| DELETE | `/deleteByRefId` | 按模型删除分享 |
| DELETE | `/deleteBySessionId` | 按会话删除分享 |
| GET | `/count` | 统计分享数 |
| GET | `/withMessages/{refId}` | 查询分享及消息明细 |
| GET | `/withMessagesBySessionId/{sessionId}` | 按会话查询分享及消息明细 |
| GET | `/withMessagesByCode/{shareCode}` | 按分享码查询分享及消息明细 |

## 3. 核心实现

### 3.1 创建分享（`createShare`）

```java
// 1. 参数校验：shareCode 非空
// 2. 校验 shareCode 全局唯一（findByShareCode，已存在抛异常）
// 3. messageIds: List → JSON 数组字符串
// 4. ytenantId = 当前租户
// 5. 默认值：shareStatus=1, eShareScope=0, passwordProtected=0, viewCount=0
// 6. 生成长短链接（generateShareUrls），写入 metadata；生成失败阻断保存
// 7. 保存并返回 shortUrl
```

### 3.2 分享码查询（`getShareWithMessagesByShareCode`）

```java
// 1. shareRepository.findByShareCode(shareCode)
// 2. 解析 messageIds JSON → 消息 id 列表
// 3. 按 id 批量查消息，组装 YonDataShareWithMessagesDTO
```

## 4. 关键设计

1. **`share_code` 全局唯一**：不可枚举，不能用自增 id 拼接（防遍历）；
2. **`message_ids` 用 JSON 数组**：一次分享多轮问答只落一行，轻；代价是无法用外键保证消息存在，删除会话联动失效靠 service 编排；
3. **无登录 + 以分享者权限展示**：权限代理的边界是「分享者授权给链接持有者看这一屏」；
4. **metadata 存长短链接**：创建时合并 longUrl/shortUrl；
5. **会话删除联动失效**：产品规则 + 一致性要求（会话删除时 deleteSharesBySessionId）。

> **风险（面试可主动讲）**：create 时未校验 `ref_id`/`session_id`/`message_ids` 是否真实存在；`view_count` 当前未观察到查看时自增；公开访问的权限/过期校验不在本表生命周期闭环。

## 5. 来源

- 代码：`chatbi/.../yondata/controller/YonDataShareController.java`、`YonDataShareServiceImpl.java`
- 需求文档：`现有文档/YonBIP详细需求文档DataMaster&YonData20260616.md` 4.9（对话转发分享：问答成对勾选、无登录、以分享者权限展示、删除失效）
- 知识库：`knowledge/codebase/持久化实体与库表/DataMaster分享记录/1.概览.md`
