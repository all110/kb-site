# Pi（pi.dev）：最小 Agent Harness 说明文档

> **是什么**：Pi 是一个**最小化 agent harness（智能体执行框架）**，由 Earendil Inc. 开发，官网 [pi.dev](https://pi.dev)，源码在 GitHub `earendil-works/pi`，npm 包名 `@earendil-works/pi-coding-agent`。
> **一句话定位（官方原话）**：「Pi is a minimal agent harness. Adapt Pi to your workflows, not the other way around.」（Pi 是极简的智能体框架；让你的工作流适配 Pi，而不是反过来。）
> **与 Claude Code / OpenClaw 的关系**：同类产品（终端型 coding agent）；OpenClaw 是真实接入 Pi SDK 的集成案例。
> 本文内容全部来自 pi.dev 官网与官方文档（2026-11-18 抓取），可对照 `https://docs.pi.dev/latest` 查证。

---

## 一、设计哲学：为什么叫「最小」

**核心思想**：Pi 只提供最少的通用能力（agent loop、工具、上下文、会话），把一切业务能力做成**可插拔的扩展**。官方对比表：

| 别的 agent「内置」的功能 | Pi 的做法 |
|---|---|
| Sub-agents（子代理） | 不内置，用扩展实现（官方有 subagent 示例） |
| Plan mode（计划模式） | 不内置，用扩展实现（官方有 plan-mode 示例） |
| Permission gates（权限门禁） | 不内置，用扩展实现 |
| Path protection（路径保护） | 不内置，用扩展实现（protected-paths 示例） |
| SSH 执行 / 沙箱 | 不内置，用扩展实现 |
| MCP 集成 | 内置，但也支持第三方扩展替换 |

> **一句话**：Pi 卖的不是功能清单，是「让你自己造功能」的机制。想要什么就 `Ask Pi to build it`——它甚至能现场改自己的扩展、`/reload` 后继续用。

---

## 二、核心架构（How Pi Works）

### 2.1 分层结构

```mermaid
flowchart TB
    UI["交互层 Interfaces"]
    AGENT["Agent 核心（Agent loop）"]
    CTX["上下文 Context"]
    SESS["会话 Session"]
    EXT["扩展与资源 Extensions & Resources"]
    TRUST["信任与权限 Trust"]

    UI --> AGENT
    AGENT --> CTX
    AGENT --> SESS
    AGENT --> EXT
    EXT --> CTX
    TRUST -.前置判断.-> SESS
```

### 2.2 Agent Loop（核心循环）

```
用户提交消息 → 加入当前分支(active branch)
→ Pi 组装模型请求（系统提示词 + 活动分支历史 + 可用工具 + 模型设置）
→ 发给 provider
→ provider 流式返回（文本 + 工具调用）
→ Pi 记录响应 → 执行每个工具调用 → 记录结果
→ 完成一个 turn；若工具结果或排队消息需要再次请求 → 再开一个 turn；否则 run 结束
```

**关键**：
- **Steering 消息**（Enter）：当前 assistant turn 之后进入，可打断剩余工具；
- **Follow-up 消息**（Alt+Enter）：agent 完成所有待办后才进入；
- **Abort**：停止当前 run，把排队消息退回编辑器。

### 2.3 上下文（Context）

- 活动分支提供对话历史，Pi 将会话条目转换成模型兼容的 user/assistant/tool-result 消息；
- 系统提示词 = 基础指令 + 发现的上下文文件（`AGENTS.md`、`SYSTEM.md`）；
- 工具定义和技能描述随请求携带，**技能的完整指令按需加载**（progressive disclosure，不爆 prompt cache）；
- Prompt templates 在输入成为 user message 前展开；选中的文件/图片/粘贴文本/shell 输出可成为消息内容；
- 扩展可注入指令或**转换上下文**（RAG、长期记忆、消息过滤都靠这个）。

### 2.4 会话（Session）

- 持久化会话是 **JSONL 文件**；会话条目构成**树**，每条路径是一个 branch；
- 当前条目标识活动分支；从更早条目继续 → 同文件内新分支；fork/clone → 复制历史到新会话文件；
- **Compaction**：插入一条 summary 条目，替换后续请求中的旧消息；原始条目保留在会话树里；
- 模型上下文从活动分支重建。

### 2.5 交互层（Interfaces）—— 四种模式

| 模式 | 说明 |
|---|---|
| Interactive | 终端 TUI 全体验 |
| Print/JSON | `pi -p "query"` 用于脚本；`--mode json` 输出事件流 |
| RPC | stdin/stdout 上的 JSON 协议，用于非 Node 集成 |
| SDK | TypeScript SDK，进程内创建并控制 agent session |

> 所有模式共用同一套 agent 与 session 机制。

### 2.6 信任与权限（Trust）

- 项目信任在加载项目设置与资源**之前**解析；
- 信任决定后加载项目资源 → 再加载上下文文件；
- 启用的工具使用 **Pi 进程所在操作系统的权限**；
- 扩展在 Pi 进程内执行（意味着扩展可访问进程权限，需审查来源）。

---

## 三、功能特性

### 3.1 安装与模型

```bash
# 官方安装器（macOS/Linux/Windows）
curl -fsSL https://pi.dev/install.sh | sh
powershell -c "irm https://pi.dev/install.ps1 | iex"
# 或 npm（需 Node 22.19+）
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
# 或 Nix
nix profile add github:earendil-works/pi/stable
```

- **15+ providers、数百模型**：Anthropic、OpenAI、Google、Azure、Bedrock、Mistral、Groq、Cerebras、xAI、Hugging Face、Kimi For Coding、MiniMax、NVIDIA、OpenRouter、Ollama 等；
- 认证走 API key 或 OAuth；`/login` 登录、`/model` 或 `Ctrl+L` 切换模型、`Ctrl+P` 循环收藏模型；
- 自定义 provider/model 通过 `models.json` 或扩展实现。

### 3.2 会话历史（树状、可分享）

- `/tree` 回到任意历史点继续（分支）；所有分支在**单个文件**里；
- 按消息类型过滤、给条目打标签（bookmark）；
- `/export` 导出 HTML；`/share` 上传到 GitHub gist 生成可分享 URL 渲染。

### 3.3 上下文工程（Context Engineering）

- **`AGENTS.md`**：项目指令，启动时从 `~/.pi/agent/`、父目录、当前目录加载；
- **`SYSTEM.md`**：按项目替换或追加默认系统提示词；
- **Compaction**：接近上下文上限时自动摘要旧消息，**完全可定制**（主题式压缩、代码感知摘要、不同摘要模型都行）；
- **Skills**：带指令和工具的能力包，按需加载；
- **Prompt templates**：Markdown 复用提示词，输入 `/name` 展开；
- **Dynamic context**：扩展可在每轮前注入消息、过滤历史、实现 RAG 或长期记忆。

### 3.4 Steer / Follow-up（运行中指挥）

- 工作中可继续发消息；
- `Enter` 发 steering 消息（当前工具后送达，打断剩余工具）；
- `Alt+Enter` 发 follow-up（等 agent 完成）。

### 3.5 极简系统提示词（token 高效）

官方强调 Pi 因**极简 system prompt** 而 token 高效——上下文里只有真正需要的东西。

---

## 四、扩展机制（Extensions）

> 这是 Pi 最核心的开放能力。**官方首页原话**：「Features that other agents bake in, you can build yourself.」

### 4.1 扩展是什么

TypeScript 模块，加载进 Pi 进程；factory 函数可注册：
- **Tools**（工具）
- **Commands**（命令）
- **Shortcuts**（快捷键）
- **Providers**（模型服务商）
- **Event handlers**（事件处理器）
- **Renderers / Terminal UI**（自定义渲染 / 终端组件）

### 4.2 官方示例扩展（可照抄）

| 示例 | 路径 |
|---|---|
| custom-compaction | `examples/extensions/custom-compaction.ts`（自定义压缩） |
| permission-gate | `examples/extensions/permission-gate.ts`（权限门禁） |
| plan-mode | `examples/extensions/plan-mode/`（计划模式） |
| protected-paths | `examples/extensions/protected-paths.ts`（路径保护） |
| sandbox | `examples/extensions/sandbox/`（沙箱） |
| ssh | `examples/extensions/ssh.ts`（SSH 执行） |
| subagent | `examples/extensions/subagent/`（子代理） |

### 4.3 ExtensionContext（扩展能拿到的能力）

- `ctx.ui` / `ctx.mode` / `ctx.hasUI`：UI 与模式
- `ctx.cwd`、`ctx.isProjectTrusted()`
- `ctx.sessionManager`：会话管理
- `ctx.modelRegistry` / `ctx.model` / `ctx.scopedModels` / `ctx.thinkingLevel`
- `ctx.signal`、`ctx.isIdle()/abort()/hasPendingMessages()`
- `ctx.shutdown()`、`ctx.compact()`、`ctx.getContextUsage()`
- `ctx.getSystemPrompt()/getSystemPromptOptions()`
- `ctx.waitForIdle()`、`ctx.newSession()`、`ctx.fork()`、`ctx.navigateTree()`、`ctx.switchSession()`、`ctx.reload()`

### 4.4 ExtensionAPI（扩展对外动作）

- `pi.on(event, handler)`：事件订阅
- `pi.registerTool(definition)`：注册工具
- `pi.sendMessage` / `pi.sendUserMessage`
- `pi.appendEntry(customType, data)`
- `pi.registerCommand(name, options)`：注册命令
- `pi.registerShortcut` / `pi.registerFlag`
- `pi.exec(command, args)`：执行外部命令
- `pi.getActiveTools()/getAllTools()/setActiveTools()`
- `pi.setModel()` / `pi.setThinkingLevel()`
- `pi.registerProvider()` / `pi.registerVirtualModel()` / `pi.registerMcpServer()`
- `pi.getSettings()`、状态管理、自定义工具、远程执行、输出截断、自定义渲染

---

## 五、MCP 集成

- 连接 **stdio 或 streamable HTTP** 的 MCP 服务器，工具/资源暴露给模型；
- 配置：用户级 `~/.pi/agent/mcp.json` + 项目级 `.pi/mcp.json`（项目配置需信任后读取）；
- 支持 **OAuth 登录**（RFC 9728/8414/8252/9207），浏览器回调、token 刷新、多服务器分别登录；
- **工具暴露控制（exposure）**：

| exposure | 行为 |
|---|---|
| `codemode`（默认） | 可从 codemode 脚本调用，不向模型声明 |
| `deferred` | 直到 `tool_search` 命中才声明 |
| `direct` | 像内置工具一样直接声明 |
| `hidden` | 注册但不可达 |

- `toolExposure` 可对单个工具覆盖；支持 `--tools` / `--exclude-tools` / `--no-mcp`；
- 资源工具：`list_mcp_resources` / `read_mcp_resource` / `list_mcp_resource_templates`；
- 扩展可 `pi.registerMcpServer(name, config)` 动态注册，也可替换内置 MCP 支持。

---

## 六、Codemode（模型写脚本调用工具）

**核心特性**：`codemode` 工具让模型写一段 **JavaScript 脚本**，在 QuickJS 沙箱里运行，调用 Pi 的其他工具 + 运行非 LLM 模型（分类器、图像模型）。**只有脚本输出到模型**——脚本可并行调用、过滤大结果。

**沙箱限制**：无 Node API、无文件系统、无网络、无定时器；只能通过工具和 `models` 触达外部。

**全局对象**：

| 全局 | 用途 |
|---|---|
| `tools.<name>(args)` | 调用工具（bash/read/edit/write/MCP） |
| `text(value)` / `image(value)` | 输出文本 / 图片 |
| `return` / `exit()` | 结束脚本 |
| `store(key,value)` / `load(key)` | 跨调用保存小 JSON 状态（branch 隔离） |
| `ALL_TOOLS` / `searchTools()` / `describeTool()` / `describeNamespace()` | 发现工具 |
| `models.classify()` / `models.generateImages()` | 非 LLM 模型 |

**限制**：VM 256MB 内存、单输出上限（16777216 字符 / 10 万调用）、最多 2 个 codemode worker、脚本不能启动脚本。

---

## 七、Skill / Prompt Template / Theme / Package

### 7.1 Skill（技能）

按需加载的指令 + 支持文件；完整指令不占系统提示词（progressive disclosure）。

### 7.2 Prompt Template（提示词模板）

可复用的 Markdown 消息，`/name` 展开。

### 7.3 Theme（主题）

终端配色 JSON。

### 7.4 Pi Package（打包分发）

把扩展/技能/提示词/主题打成一个包，通过 **npm 或 git** 分发：

```bash
pi install npm:@example/pi-tools@1.0.0
pi install git:github.com/example/pi-tools@v1
pi install ./local-package
```

包结构：

```
my-pi-package/
├── package.json
├── extensions/
├── skills/
├── prompts/
└── themes/
```

或显式 manifest（`pi` key in package.json）：`extensions` / `skills` / `prompts` / `themes` 路径 + glob。

- 源：npm / git / URL / local；版本钉住；
- `pi-package` keyword 可进包画廊；
- 宿主提供的包（`@earendil-works/pi-*`、`typebox`）放 `peerDependencies`；
- 支持 changelog 展示、依赖声明、资源筛选（`extensions`/`skills`/`prompts` 白名单/黑名单）。

---

## 八、与 Claude Code 的对比（面试/选型时用）

| 维度 | Pi | Claude Code |
|---|---|---|
| 定位 | 最小 harness，扩展驱动 | 功能完整的商业产品 |
| 子代理/计划模式 | 不内置，扩展实现 | 内置 |
| 权限门禁/路径保护/沙箱 | 扩展实现 | 内置（权限系统） |
| 系统提示词 | 极简，可完全替换（SYSTEM.md） | 固定 + AGENTS.md |
| 会话 | 树状分支 + 单文件 JSONL | 会话/checkpoint |
| MCP | 内置 + 可替换 | 内置 |
| 模型 | 15+ provider，切换模型 | 多 provider |
| 分发 | npm/git 包 | 技能/插件 |
| 代码 | 开源（earendil-works/pi） | 闭源 |

> **选型判断**：要「开箱即用 + 官方兜底」选 Claude Code；要「最小内核 + 完全掌控 + 自己造功能」选 Pi。两者都符合 MCP / skills / AGENTS.md 生态。

---

## 九、快速上手

```bash
# 1. 安装
curl -fsSL https://pi.dev/install.sh | sh
# 2. 进入目录启动
cd /path/to/folder && pi
# 3. 登录选模型
/login   # 或 /model
# 4. 给任务
# 总结 @meeting-notes.md 并把行动项存到 action-items.md
# 5. 继续上次会话
pi --continue
# 6. 自定义
# AGENTS.md 项目指令 / skill / prompt template / extension / package
```

---

## 十、来源

- 官网：https://pi.dev （首页「Why Pi」、四模式、扩展、MCP、codemode 等）
- 文档：https://docs.pi.dev/latest （how-pi-works / quickstart / extensions / codemode / mcp / packages）
- GitHub：https://github.com/earendil-works/pi
- npm：https://www.npmjs.com/package/@earendil-works/pi-coding-agent
- 博客：https://earendil.com/posts/pi-1-0/ 、https://earendil.com/posts/pi-durable/ 、https://earendil.com/posts/you-said-no-mcp/
- 集成案例：https://github.com/OpenClaw/OpenClaw
