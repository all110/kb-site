# YonData 接口调用方分析：前端与 Skill 在哪里调用这些接口

> **回答的问题**：`YonData技术架构图.md` 里那一堆 `/yondata/*` 接口（会话、消息、订阅、分享、知识、范围、LLM、搜索、发布等），前端是在哪里调用的？还有哪些调用方？
>
> **一句话结论**：
> - **产品前端**（YonWork 客户端 Data 模块）**不在本工作区仓库里**——前端源码在 YonWork 客户端的独立仓库。但后端有明确证据说明前端调用路径：控制器挂在 `/yondata/*`，另有 `YonDataRouteFilter` 把**旧前缀 `/data/master/*`** 透明重写到 `/yondata/*`（更名前前端用 `/data/master/*`，更名后兼容）。
> - **Skill 侧**（Python/TS 技能）**在本工作区有完整证据**：`iuap-dp-skills` 里有 3 个技能（查询、订阅、诊断）通过 `agent_request_client` 封装，经 Bash Request Gateway 调用 `/yondata/*` 接口。
>
> 下面是逐条证据。

---

## 一、产品前端在哪（重要事实）

**本工作区没有 YonData 产品前端源码。** 前端是 YonWork 客户端（桌面端）里的 Data 模块，属于独立的客户端仓库，不在 `repos/` 的 9 个后端仓库里。

**但后端代码能证明前端调用路径**：

| 证据 | 代码位置 | 说明 |
|---|---|---|
| 控制器挂在 `/yondata/*` | `chatbi/.../chat/yondata/controller/*.java` | 18 个 Controller，路径前缀都是 `/yondata/` |
| 旧前缀 `/data/master/*` 兼容重写 | `chatbi/.../chat/yondata/filter/YonDataRouteFilter.java` | 命中 `/data/master/*` 或 `/yondata/*` 的请求，包装后统一映射到 `/yondata/*` 控制器 |
| 过滤器注册 | `YonDataRouteFilterConfig.java` | `addUrlPatterns("/data/master/*", "/yondata/*")` |
| 注释说明 | `YonDataRouteFilter.java` 类注释 | 「双路由重写：/data/master/*、/yondata/* -> /yondata/*」 |

> **这意味着什么**：YonData 更名（2026-07-23）前，前端调用的路径是 `/data/master/*`；更名后后端新增 `/yondata/*` 前缀，并加了一个过滤器**透明兼容旧前缀**——老前端不用改，新前端用 `/yondata/*`。这个 filter 就是「前端在调用这些接口」的直接后端证据。

**前端调用的接口全景**（对应架构图接入层，18 个 Controller）：

| 前端功能 | 调用的接口 |
|---|---|
| 对话主界面 / 历史会话 | `/yondata/conversation/*`（create/get/list/updateTitle/pin/delete）、`/yondata/message/*` |
| 我的订阅 / 订阅管理 | `/yondata/subscription/*`、`/yondata/subscription-message/*` |
| 分享链接生成/查看 | `/yondata/share/*` |
| 知识管理（数据来源） | `/yondata/scope/*`（compute/computeLite）、`/yondata/scope-config/*` |
| 知识管理（看板/业务知识） | `/yondata/know/*`、`/yondata/knowledge/*` |
| 设置（大模型/联网搜索） | `/yondata/llm-config/*`、`/yondata/search-config/*`、`/yondata/websearch/*` |
| 发布 / 上架 | `/yondata/push/*`、`/yondata/push/rel/*` |
| 关注数据专家 | `/yondata/follow/*` |
| 文件上传 | `/yondata/file/*` |
| 环境/用户信息 | `/yondata/env/*` |
| 模型列表 | `/yondata/agent/*` |

---

## 二、Skill 侧调用（本工作区可验证）

**Skill 是另一种「前端」**：数据智能体的技能（SKILL.md 驱动的 Python/TS 脚本）在运行时也要调这些接口。它们通过 **`agent_request_client`** 封装，经 **Bash Request Gateway** 转发。

### 2.1 调用链路

```
Skill 脚本（Python/TS）
  → agent_request_client.post/get（gzip+base64 封装 Datas）
  → Bash Request Gateway（拦截 x-target-api 匹配 /yondata/*）
  → 改写为 /iuap-data-analytic/data/master/subscription/*（本地协议处理）
  → 或直达 /yondata/* 后端 Controller
```

### 2.2 调用封装代码位置

| 文件 | 作用 |
|---|---|
| `iuap-dp-skills/project/_shared/agent_request_client.ts`（180 行） | TS 版共享客户端：`_prepare` 选服务端点、`post_file`/`post`/`get` |
| `iuap-dp-skills/project/_shared/agent_request_client.py` | Python 版共享客户端 |
| `iuap-dp-skills/project/_shared/requests_proxy.ts`（888 行） | 路由模式检测（YonClaw 私有代理 / 用友公有云 / 三方私有代理）+ 请求转发 |
| `iuap-dp-skills/project/_shared/shared_config.yaml` | 服务端点表（见下） |
| `iuap-dp-skills/project/_shared/session_credentials.ts` | 会话凭据 |

### 2.3 服务端点表（shared_config.yaml）

| 服务 | YonClaw 私有代理 | 用友公有云 / 三方私有 |
|---|---|---|
| analytic（分析） | `/iuap-api-gateway/yonbip/CPC/analytic/proxy/post|get|file` | `/iuap-data-analytic/proxy/api` |
| common（公共） | `/iuap-api-gateway/yonbip/CPC/common/proxy/post|get|file` | `/iuap-data-common/proxy/api` |
| datafusion（数据融合） | `/iuap-api-gateway/iuap_data/iuap-data-datafusion/proxy/ddpost|ddget` | `/iuap-data-datafusion/proxy/api` |

### 2.4 三个技能实际调用哪些 `/yondata/*` 接口（已核实）

| 技能 | 调用的接口 | 代码 |
|---|---|---|
| **iuap-data-querying（查询）** | `/yondata/scope/computeLite`、`/yondata/know/searchBoard`、`/yondata/know/getFilterCandidate` | `project/data-agent/iuap-data-querying/scripts/infra/api.py`（LEGACY_ANALYTIC_SCOPE_PATH 等常量） |
| **iuap-data-subscribing（订阅）** | `/yondata/subscription/create|update|delete|switchActive|execute/{id}|get/{id}|my|listByCondition`（8 个操作） | `project/data-agent/iuap-data-subscribing/scripts/subscription_api.py` |
| **data-query-diagnostics（诊断）** | `/yondata/know/searchBoard`、`/yondata/scope/computeLite` | `project/data-agent/data-query-diagnostics/scripts/report.py`（BOARD_SEARCH_SUFFIX、SCOPE_SUFFIX） |

> **说明**：查询技能把 `/yondata/*` 标注为「Legacy YonBIP analytic-platform contract」——注释明确写「These server-owned route and field names remain only at this outbound adapter boundary until the platform API is renamed; YonData runtime code uses YONDATA_RESOURCE_ID internally」。也就是 skill 保持旧路径，由 Gateway 改写。

### 2.5 订阅技能的接口用法（最完整示例）

`subscription_api.py` 顶部注释把 8 个操作和 URL 全部列出：

```python
# create（默认）：POST   /yondata/subscription/create
# update：        POST   /yondata/subscription/update
# delete：        POST   /yondata/subscription/delete?id=xxx
# switch_active： POST   /yondata/subscription/switchActive?id=xxx&bActive=0|1
# get：           GET    /yondata/subscription/get/{id}
# execute：       POST   /yondata/subscription/execute/{id}
# list_mine：     GET    /yondata/subscription/my
# list_search：   POST   /yondata/subscription/listByCondition
```

字段映射（Skill 通用字段 ↔ 后端字段）：

```python
# create 时：executionContextRef → dataMasterChatId, resourceId → dataMasterId
# list_search 时：resourceId → refId
# 响应：dataMasterChatId → executionContextRef, refId → resourceId, define → executionDefinition
```

---

## 三、调用方汇总表

| 调用方 | 类型 | 在哪里 | 调用路径 |
|---|---|---|---|
| **YonWork 客户端 Data 模块** | 产品前端（桌面端） | 独立客户端仓库（不在本工作区） | `/data/master/*`（旧，被 filter 重写）→ `/yondata/*`（新） |
| **BIP Web 端** | 产品前端（Web） | 独立前端仓库 | `/yondata/*` |
| **iuap-data-querying 技能** | Skill（Python） | `iuap-dp-skills/project/data-agent/iuap-data-querying/` | `/yondata/scope/computeLite`、`/yondata/know/searchBoard`、`/yondata/know/getFilterCandidate` |
| **iuap-data-subscribing 技能** | Skill（Python） | `iuap-dp-skills/project/data-agent/iuap-data-subscribing/` | `/yondata/subscription/*`（8 个操作） |
| **data-query-diagnostics 技能** | Skill（Python） | `iuap-dp-skills/project/data-agent/data-query-diagnostics/` | `/yondata/know/searchBoard`、`/yondata/scope/computeLite` |
| **agent_request_client** | 共享客户端封装 | `iuap-dp-skills/project/_shared/`（ts + py） | 服务端点表（见 2.3） |

---

## 四、关键结论（面试/讲解用）

> **「前端在哪里调用这些接口？」**
>
> 分两层：
> 1. **产品前端**（YonWork 客户端 Data 模块 / BIP Web）调 `/yondata/*`；更名前的旧路径 `/data/master/*` 由后端的 `YonDataRouteFilter` 透明重写兼容——所以前端历史版本不用改代码。
> 2. **Skill 侧**也调这些接口，通过 `agent_request_client` 共享封装 + Bash Request Gateway 转发，路径保持 `/yondata/*`，由 Gateway 改写到达后端。本工作区里 `iuap-dp-skills` 有 3 个技能可验证：查询（scope/know）、订阅（subscription 8 操作）、诊断（searchBoard/scope）。
>
> 产品前端源码不在这套仓库里（在 YonWork 客户端仓库），但后端挂载点 + 路由过滤器 + Skill 调用三处证据，能完整说明「接口被谁、以什么路径调用」。

---

## 五、来源

- 后端路由：`repos/iuap-data-analytic/chatbi/.../chat/yondata/filter/YonDataRouteFilter.java`、`YonDataRouteFilterConfig.java`
- Skill 共享客户端：`repos/iuap-dp-skills/project/_shared/agent_request_client.ts`、`requests_proxy.ts`、`shared_config.yaml`
- 查询技能：`repos/iuap-dp-skills/project/data-agent/iuap-data-querying/scripts/infra/api.py`
- 订阅技能：`repos/iuap-dp-skills/project/data-agent/iuap-data-subscribing/scripts/subscription_api.py`
- 诊断技能：`repos/iuap-dp-skills/project/data-agent/data-query-diagnostics/scripts/report.py`
