# 在线编程教学平台：简历与面试材料

> 本目录是 `voyager-alpha` 组织下「在线编程」相关仓库的知识整理，用于简历与面试准备。
> **编写口径**（与 `docs/yondata` 一致）：按项目功能整体编写，不区分谁的提交；
> 每个功能点配代码位置，方便面试时指着代码展开；个人贡献单独列证据，不冒领。

## 代码来源

`repos/` 下 9 个仓库，与本文档的对应关系：

| 仓库 | 语言 / 规模 | 作用 | 本文档中的位置 |
|---|---|---|---|
| `onlinecode-backend` | Java，161 个 `.java`，246 次提交 | 教学业务后端：课程、实验、作业、签到、资源、K8s 编排、Word 实验报告 | 课程与教学业务详解、代码实验与文档编辑器、K8s容器编排与异步任务 |
| `onlinecode_frontend` | Vue 2，24 个 `.vue`，38 次提交 | 学生端与教师端 Web | 前端工程与权限 |
| `autoscaler-operator` | Go，2719 个 `.go`，55 次提交 | 自定义资源 `AutoScaler` 的 Operator，负责把 CRD 落成 Pod/Service/Ingress | 弹性算力与 Operator |
| `voyager-manager` | Go，3554 个 `.go`，30 次提交 | admission webhook：Pod 挂 NAS/PVC、预留 AutoScaler 准入校验 | 弹性算力与 Operator |
| `autoscaler-operator-java-client` | Java，11 个文件 | CRD 的 Java 模型（后端 `DomainGpugroup*` 实体类的来源） | K8s容器编排与异步任务 |
| `base-images` | Shell / Dockerfile | JupyterLab 基础镜像（JDK 11 + Maven + Node 16 + Python 3.9 + ijava 内核） | 代码实验与文档编辑器 |
| `architecuture-library` | drawio / vsdx | 架构图与网络连通性设想 | 架构-容器化在线编程平台 |
| `system-secret` | Markdown | 配置说明 | 部署-平台运行形态 |
| `k8s_artificial_intelligence` | — | 远端为空仓库 | — |

## 文档结构

| 分类 | 文档 | 内容 |
|---|---|---|
| 简历与总览 | [项目总览-在线编程平台.md](项目总览-在线编程平台.md) | 一句话定位、业务背景、技术栈、规模数字、个人贡献证据 |
| | [简历-在线编程平台.md](简历-在线编程平台.md) | 简历条目（标准版 / 精简版）、按岗位方向的取舍、每条的证据出处 |
| 架构与链路 | [导学-在线编程平台.md](导学-在线编程平台.md) | 读代码的路线：从登录到拉起容器，先看哪、后看哪 |
| | [架构-容器化在线编程平台.md](架构-容器化在线编程平台.md) | 分层架构、模块划分、与 OpenStack 版的关系 |
| | [链路-从课程到容器.md](链路-从课程到容器.md) | 一条完整调用链：建课 → 学生进实验 → 拉起 Pod → Jupyter → 下课回收 |
| | [部署-平台运行形态.md](部署-平台运行形态.md) | 镜像、Namespace、Ingress、NAS、RabbitMQ、K8s 配置文件 |
| 模块详解 | [课程与教学业务详解.md](课程与教学业务详解.md) | 用户/课程/实验/资源/模板的数据模型与业务规则 |
| | [代码实验与文档编辑器.md](代码实验与文档编辑器.md) | JupyterLab 容器、iframe 嵌入、Word/HTML/PDF 实验报告 |
| | [作业与签到.md](作业与签到.md) | 作业提交、统计、签到有效期与导出 |
| | [K8s容器编排与异步任务.md](K8s容器编排与异步任务.md) | CRD 建模、K8s 客户端封装、线程池任务、状态机 |
| | [弹性算力与Operator.md](弹性算力与Operator.md) | Go Operator 的 CRD、Reconcile、扩缩容、webhook |
| | [前端工程与权限.md](前端工程与权限.md) | Vue 2 结构、路由、登录态、iframe 编程页、技术债 |
| 面试 | [面试题库-在线编程平台.md](面试题库-在线编程平台.md) | 按「问题 → 考点 → 完整答案 → 代码出处 → 追问」组织 |
| | [面经-在线编程平台.md](面经-在线编程平台.md) | 项目简介、简历 bullet、按主题的面试问题与源码证据 |
| | [知识发散-K8s与云原生.md](知识发散-K8s与云原生.md) | CRD/Operator、调度、存储、网络、可观测性的发散知识 |

## 事实纪律

- **代码位置**一律写「仓库相对路径 + 类名/方法名」，可对照 `repos/` 复核；
- **数字**只用能点开 git 记录的（提交数、文件数、代码行数）；
- **不记录**任何密码、令牌、内网明文凭据；源码里出现的硬编码口令只在「技术债」里提示存在，不抄值；
- 面试口径：「我们」指团队，「我经手过」具体到模块。
