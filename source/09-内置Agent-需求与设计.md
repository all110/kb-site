# 内置 Agent：需求与设计

> **状态：2026-11-26 起下线**。AI 助手入口、`site/assets/agent.js` 与相关 DOM 已从站点移除；`tools/kb_agent.py` 与本文保留，供恢复时使用。

| 项目 | 内容 |
|---|---|
| 项目名称 | YonData 面试知识库（yondata-kb）· 内置 Agent |
| 文档编号 | YD-KB-AGT-001 |
| 版本 | v1.0 |
| 上游文档 | [08-本地服务与模型配置-需求与设计.md](08-本地服务与模型配置-需求与设计.md)、[07-内置AI改写-需求与设计.md](07-内置AI改写-需求与设计.md) |
| 设计参照 | pi.dev 的最小 agent harness（见 `docs/yondata/pi最小Agent说明文档.md`） |
| 编写日期 | 2026-11-20 |
| 适用范围 | `tools/kb_agent.py`、`site/assets/agent.js`、`kb_server.py` 的 `/api/agent/*` 路由 |

---

## 1. 需求

### 1.1 用户原话

> 「AI 改写助手在右侧弹出来，可以自己手动把它调出来。出现对话历史。还有这个 AI 助手不仅仅是对话，它能够有 agent 的思考能力，你要基于 pi.dev 做一个完整的 agent，能类似于目前的这个 Claude 功能，不仅仅有简单的改写。」

拆成可验收的句子：

| 编号 | 需求 |
|---|---|
| FR-AG-01 | 右侧面板可以**手动唤起**，不必先框选文字 |
| FR-AG-02 | 有**对话历史**：列表可切换、可删除，刷新后还在 |
| FR-AG-03 | 能**多轮对话**，记得上文 |
| FR-AG-04 | 有 **agent 能力**：自己决定调工具、看结果、再决定下一步，而不是一次问答 |
| FR-AG-05 | 工具要能**查知识库和源码**，回答要有出处 |
| FR-AG-06 | 运行中能**停止**，能看到它在干什么（思考 / 调工具 / 写答案） |
| FR-AG-07 | 改动源文件这类有副作用的操作要**先征得同意** |
| FR-AG-08 | 原来的「框选改写」不能丢，两者在同一面板里切换 |

### 1.2 为什么参照 pi 而不是自己造一套

pi.dev 的核心是一套很薄的 agent loop：

```text
组装上下文（系统提示词 + 活动分支历史 + 工具定义）
  → 调模型（流式，可能带工具调用）
  → 记录响应 → 逐个执行工具 → 回灌结果
  → 还有工具结果？再来一轮；否则结束
```

这套结构没有多余的抽象，正好能映射到纯标准库的 Python 实现。所以本文按它的分层来做，但**不引入 Node/TypeScript、不依赖 pi 运行时**——本仓库只有 Python 3。

### 1.3 硬约束

| 编号 | 约束 | 理由 |
|---|---|---|
| C-AG-1 | 只用 Python 标准库 + 原生 JS | 沿用 ADR-01 零依赖 |
| C-AG-2 | 工具只读知识库与 `repos/`；写入正式文档必须审批 | 知识库纪律 |
| C-AG-3 | 会话落 `.runtime/`，不进仓库 | 仓库规范 |
| C-AG-4 | 模型密钥只在服务端 | 08 ADR-11 |
| C-AG-5 | 上游不支持工具调用时降级为普通对话，并明确告知 | 不能假装有 agent 能力 |

---

## 2. 架构

### 2.1 分层（对应 pi 的概念）

| pi 的概念 | 本实现 | 位置 |
|---|---|---|
| Agent loop | `AgentService._run()` | `kb_agent.py` |
| Tools | `TOOLS` + `TOOL_FUNCS` 注册表 | `kb_agent.py` |
| Context | `build_messages()`：系统提示词 + 分支历史 + 工具定义 | `kb_agent.py` |
| Session（JSONL + 树） | `SessionStore`：`*.jsonl` + `*.meta.json`，每条带 `parent` | `kb_agent.py` |
| Compaction | `history_messages()`：旧工具结果截断 + 超限丢早期轮次 | `kb_agent.py` |
| Steering / Abort | `Run.aborter` + 前端「停止」 | `kb_agent.py` / `agent.js` |
| Permission gate | `NEEDS_APPROVAL` + `/api/agent/approve` | 两边 |
| Interfaces（TUI/JSON/SDK） | 只做一种：SSE 事件流给浏览器 | `kb_server.py` |

### 2.2 一次请求的时序

```text
浏览器                          kb_server                    kb_agent
   │ POST /api/agent/chat ────────▶│
   │                              │ start(): 建 Run，开线程 ─────▶│
   │ ◀──── {sessionId, runId} ────│                              │
   │                              │                              ├─ 追加 user 条目
   │ GET /api/agent/stream?run=… ─▶│                              ├─ loop:
   │                              │                              │   组装 messages
   │                              │                              │   调模型（流式）
   │ ◀── SSE: thinking ───────────│◀──── Run.events ─────────────┤
   │ ◀── SSE: text ───────────────│                              │
   │ ◀── SSE: tool_call ──────────│                              ├─ 执行工具
   │ ◀── SSE: tool_result ────────│                              ├─ 追加条目
   │                              │                              │   （有 tool_calls 就再来一轮）
   │ ◀── SSE: done ───────────────│◀─────────────────────────────┤ 结束
```

SSE 而不是 WebSocket：`EventSource` 是浏览器自带能力，服务端用标准库写几十行就够；单向推送也正好匹配「模型在说话，人在看」的形态。

`from=<seq>` 参数让断线重连能续上：`Run` 里的事件带递增 `seq`，客户端带上已收到的位置就能只补新事件。

### 2.3 工具集

| 工具 | 作用 | 读/写 | 需要审批 |
|---|---|---|---|
| `kb_list_docs` | 列出全部文档与字数 | 读 | — |
| `kb_search` | 关键词检索，返回文档 + 行号 + 片段 | 读 | — |
| `kb_outline` | 某篇的标题结构 | 读 | — |
| `kb_read` | 按行读文档，带行号 | 读 | — |
| `repo_search` | 在 `repos/` 里正则检索源码 | 读 | — |
| `repo_read` | 读源码文件片段 | 读 | — |
| `draft_write` | 写成稿到 `.runtime/agent/drafts/` | 写（隔离区） | — |
| `doc_edit` | 改正式文档的一小段 | 写（源文件） | **是** |
| `kb_build` | 重跑 `build_kb.py` | 执行 | — |

设计取舍：

- **为什么 `draft_write` 不需要审批**：草稿目录是隔离的，不改变任何事实来源；让它自由写，用户再决定要不要采纳。
- **为什么 `doc_edit` 需要审批**：它是唯一会改 `docs/yondata/*.md` 的路径，这和 ADR-02「站点不是内容真相源」直接相关，必须有人在场点一下。
- **`kb_build` 不审批**：它只读文档、重建产物，可重复执行。改完文档如果不同步构建，站点就会滞后（08 L-01），所以让 agent 自己能收尾更合理。

### 2.4 上下文组装与压缩

```text
system      = SYSTEM_PROMPT（角色、工作方式、硬性规则、回答结构）
messages    = 活动分支的 user / assistant(tool_calls) / tool 序列
tools       = 9 个工具的 JSON Schema
```

压缩两层：

1. **条目级**：超过最近 10 条之外的 `tool` 结果截断到 800 字符，并在末尾注明「已压缩」；
2. **会话级**：总字符数超过 14 万时，只保留最后三分之一并插入一条「更早的对话已因长度压缩省略」。

这是在**不额外调一次模型做摘要**的前提下做到的近似 compaction——摘要式压缩更好，但要额外花一次 token，等真有需要再加。

### 2.5 会话存储

```text
.runtime/agent/sessions/
├── s1a2b3c4d5.jsonl      ← 全部条目，一行一条
└── s1a2b3c4d5.meta.json  ← 标题、创建/更新时间、当前 head
```

条目结构：

```json
{"id":"e1f2a3b4","parent":"e0","ts":"…","type":"assistant",
 "content":"…","thinking":"…","toolCalls":[{"id":"call_x","name":"kb_search","args":{"query":"RBO"}}]}
{"id":"e1f2a3b5","parent":"e1f2a3b4","ts":"…","type":"tool",
 "callId":"call_x","name":"kb_search","result":"…","ok":true}
```

`parent` 已经在写，为将来的「回到某个节点另开分支」留好了位置；当前界面只用线性 head。

### 2.6 面板形态

右侧面板从一个页面变成三个：

| Tab | 内容 |
|---|---|
| **对话** | 消息流、工具卡、思考过程、输入框、上下文条 |
| **改写** | 07 原有的「选中内容 → 改写结果 → 覆盖/复制」 |
| **历史** | 会话列表：切换、删除、新建 |

唤起方式：右下角常驻的「AI 助手」悬浮按钮（不占正文），以及框选后的浮动小按钮（打开改写）。`Esc` 从历史回到对话，再按一次收起面板。

### 2.7 选区与上下文

在正文里选中一段文字后，面板底部出现「上下文」条。下一条消息会自动带上这段文字，并在提示里注明「用户当时选中的上下文」。上下文条上还有「用改写处理」，一键切到改写 Tab 对同一段发起改写——这是把两个 Tab 连起来的唯一入口。

---

## 3. 关键决策

### 3.1 为什么 agent loop 放服务端（ADR-13）

浏览器里也能跑循环，但每一轮都要重新发请求、重新拿工具结果，还要在页面里维护状态机；放服务端则是一个线程跑完整个循环，前端只消费事件流。另外工具要读文件系统，浏览器本来也做不到。

### 3.2 为什么不用 WebSocket（ADR-14）

`EventSource` 自带断线重连、`Content-Type` 协商、消息分帧；服务端只需要 `Content-Type: text/event-stream` 加轮询 `Run.events`。代价是只能服务端→客户端单向，但「停止」用另一个普通的 POST 就够了。

### 3.3 为什么工具调用失败要降级而不是报错（ADR-15）

部分网关（含本次实测的 `token.yyrd.com` 早期版本）对 `tools` 字段的形状要求不一致，直接 `400`。如果硬报错，用户会以为知识库坏了。所以遇到带 `tool`/`function` 关键词的 400，就去掉工具重试一次，并在回答前显式说明「上游不支持工具调用，已降级为纯对话」——**能力降级可以说，但不能假装没降级**（同 07 的诚实性要求）。

### 3.4 为什么审批卡不做成通用弹窗（ADR-16）

只有 `doc_edit` 一个工具需要审批，做成通用的模态弹窗反而打断阅读。现在的形态是：审批卡**嵌在对话流里**，显示文档名和 `- / +` 的改动预览，点「允许」或「拒绝」后原地变成结果，对话继续。

---

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/agent/sessions` | 会话列表（标题、时间） |
| GET | `/api/agent/session?id=` | 单个会话的全部条目 |
| POST | `/api/agent/session` | 新建会话 |
| POST | `/api/agent/session/delete` | 删除会话 |
| POST | `/api/agent/chat` | `{sessionId?, text, context?}` → `{runId, sessionId}` |
| GET | `/api/agent/stream?run=&from=` | SSE 事件流 |
| POST | `/api/agent/abort` | `{runId}` 中止 |
| POST | `/api/agent/approve` | `{runId, callId, allow}` 回应审批 |

### 4.1 事件类型

| type | 字段 | 前端表现 |
|---|---|---|
| `user` | `text, context` | 用户气泡 |
| `thinking` | `text` | 折叠的思考块，实时增长 |
| `text` | `text` | 正文追加 |
| `tool_call` | `callId, name, args` | 工具卡出现，状态「运行中…」 |
| `tool_result` | `callId, ok, result` | 工具卡变「完成 / 失败」，点标题展开结果 |
| `approval` | `callId, name, preview` | 审批卡 |
| `note` | `text` | 以引用块插入回答 |
| `done` / `aborted` / `error` | `content` / `message` | 收尾 |
| `end` | `status, seq` | 流结束标记 |

---

## 5. 验收

在本地服务（8766）上用真实模型 `deepseek-v4.1-flash`（推理模型，先思考后作答）与 `token.yyrd.com` 网关验证：

| 编号 | 检查项 | 实测 |
|---|---|---|
| AG-01 | 手动唤起面板 | 右下角「AI 助手」按钮点击后面板滑出，按钮隐藏；Esc 收起后按钮恢复 |
| AG-02 | 多轮记忆 | 第 1 轮问 RBO 命中文档，第 2 轮「刚才那篇里…原文怎么说的」，模型直接引用第 231 行原句，不再搜索 |
| AG-03 | 自主调工具 | 「知识库有哪些文档」→ 调 `kb_list_docs` → 回答「35 篇，第一篇 ChatBI-会话与消息」 |
| AG-04 | 工具卡实时状态 | 「搜索知识库|完成」「读文档|完成」，点击标题展开结果原文 |
| AG-05 | 回答带出处 | 「《SQL动态优化配置机制详解》第 231 行」并引用原句 |
| AG-06 | 停止 | 长任务运行中点「停止」，3 秒内状态清空，回答末尾显示「已停止。」 |
| AG-07 | 上游不支持工具时降级 | 首次实测返回 400 `tools.type` 无效，自动降级并在回答中声明 |
| AG-08 | 审批拒绝 | 对 `doc_edit` 点「拒绝」，工具结果为「用户拒绝了这次操作」，源文件未变（`diff` 无输出） |
| AG-09 | 审批允许 | 单元测试验证 `resolve_approval` → `Approval.allow=True` → 事件已置位；拒绝路径与未知 callId 均返回 false |
| AG-10 | 历史持久化 | 刷新页面后历史列表仍在；点非当前会话可恢复全部消息与工具卡 |
| AG-11 | 改写 Tab 不回归 | 切到改写，选中 30 字 → 覆盖原文可用 → 结果 36 字，正常 |
| AG-12 | 上下文条与联动 | 选中正文后底部出现「上下文 <片段>」，点「用改写处理」自动切到改写 Tab 并复用该选区 |
| AG-13 | 深色主题 | 面板正文 `rgb(230,233,238)`，背景沿用 `--bg-elev` |
| AG-14 | 打印 | `@media print` 隐藏面板、Tab、悬浮按钮 |

---

## 6. 局限

| 编号 | 局限 | 说明 |
|---|---|---|
| L-AG-01 | 没有分支切换界面 | 条目已带 `parent`，但界面只有线性历史；回到中间节点另开分支还没做 |
| L-AG-02 | 压缩是截断式的 | 不是模型摘要；超长会话会丢失早期细节 |
| L-AG-03 | 工具是固定的 9 个 | 没有 pi 那种「让 agent 自己写扩展」的机制；加工具要改 Python |
| L-AG-04 | 没有子代理 | pi 的 subagent 扩展没有对应实现 |
| L-AG-05 | 停止是协作式的 | 在等模型流的时候能立刻断；在本地工具执行中要等它跑完（工具都很短） |
| L-AG-06 | 推理模型更慢更贵 | 思考 tokens 也计费，日常小改写用「改写」Tab 更划算 |

---

## 7. 变更记录

| 版本 | 日期 | 变更 | 作者 |
|---|---|---|---|
| v1.0 | 2026-11-20 | 初版：pi 风格 agent loop、9 个工具、SSE 流、会话历史、审批门禁、对话/改写双 Tab | 郑佳明 |
