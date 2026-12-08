# 知识发散：K8s 与云原生

> 面试官从「在线编程平台」往深处问，大概率落在这几个方向：CRD 与声明式、Operator 模式、调度、存储、网络、可观测性、安全。
> 每题按「他们想听什么 → 核心概念 → 在本项目里的落点」组织，**项目落点是真实的，通用知识是标准的**。

---

## 1. 声明式 API 与 Operator 模式

### 1.1 他们想听什么

你是否真的理解「期望状态 vs 实际状态」，而不是把 Operator 当成「会调 API 的定时任务」。

### 1.2 核心

```text
声明式：你描述「要什么」（spec），控制器负责「让它变成这样」（status 收敛）
命令式：你描述「怎么做」（create this，then that），失败了自己收拾
```

**Operator = CRD + Controller**。CRD 定义了新的业务对象，Controller 是这个对象的「运维知识编码」。
Operator 的 Reconcile 必须是**幂等**的——同一个对象被反复处理，结果要一致。

### 1.3 项目落点

- `AutoScaler` 就是新对象；
- `Reconcile` 里「Pod 不够就补、Service 没有就建、状态不对就改」是幂等的；
- **反例**：`Completed` 短路让它变成了「一次性执行」，不是持续收敛——这是项目里最值得反思的设计。

### 1.4 延伸追问

| 问题 | 要点 |
|---|---|
| Reconcile 返回 error 会发生什么？ | controller-runtime 用指数退避重新入队 |
| 为什么不能把业务逻辑塞进 Reconcile 并阻塞 | Reconcile 有并发数限制（本项目 `MaxConcurrentReconciles: 10`），阻塞会拖慢所有对象 |
| Status 子资源有什么用 | 分离 spec 与 status，避免用户改 status；本项目开了 `+kubebuilder:subresource:status` |

---

## 2. 调度与资源

### 2.1 他们想听什么

学生环境的 Pod 怎么落到有 GPU / 大内存的节点？资源不够会怎样？

### 2.2 核心

| 概念 | 说明 |
|---|---|
| requests / limits | 调度按 requests，运行时限 limits |
| QoS 等级 | Guaranteed（req=limit）/ Burstable / BestEffort |
| 节点亲和 / 污点容忍 | 把 Pod 引到特定节点（GPU 节点） |
| ResourceQuota / LimitRange | Namespace 级别的总量与单 Pod 上限 |
| PriorityClass / 抢占 | 教学场景可以给教师环境更高优先级 |

### 2.3 项目落点

- 项目**没有**在 podTemplate 里设 requests/limits（`createAutoScalerSpecPodTemplateSpec` 只设了 ports/command/args/image）；
- 也没有 ResourceQuota；
- `architecuture-library` 里有「机柜网络结构」「容器应该怎么拉起」的图，说明资源规划在部署侧做。

**面试可以这么说**：

> 「我们没做资源配额，这是缺陷。教学场景里一个学生跑深度学习实验，可能把一个节点吃满，影响同节点的其他学生。如果重做，我会在课程 Namespace 上加 ResourceQuota，并在 podTemplate 里根据课程类型设 requests。」

---

## 3. 存储

### 3.1 核心

| 概念 | 说明 |
|---|---|
| PV / PVC | 存储的抽象：PV 是实际存储，PVC 是申请 |
| StorageClass | 动态供给模板 |
| AccessMode | RWO / ROX / RWX / RWOP |
| subPath | 同一个 PVC 的不同子目录挂给不同 Pod，节省 PVC 数量 |
| CSI | 容器存储接口，NFS / 云盘都通过它接入 |

### 3.2 项目落点

- 每个学生一个 PVC（RWX，NFS subpath 型 StorageClass），由 webhook 在运行期创建；
- 教师共享盘是另一个 PVC，只读挂载；
- `PvcMapPvManager` 看到带 label 的 PVC 就自动补 StorageClass。

**为什么 RWX**：一个 Pod 可能被重建，PVC 要能被新 Pod 挂上；共享盘要同时被多个学生 Pod 挂载。

**为什么 subPath**：NFS 上一个大目录，每个学生的 PVC 实际是不同子目录，避免每个学生一个独立 NFS export。

---

## 4. 网络

### 4.1 核心

| 概念 | 说明 |
|---|---|
| Service | 稳定的虚拟 IP + 负载均衡到 Pod |
| Ingress | L7 路由（host / path → Service） |
| NetworkPolicy | Pod 级网络隔离 |
| CNI | 网络插件（Calico / Flannel / Cilium） |

### 4.2 项目落点

- 每个学生环境一个 Service（9876）+ 一个 Ingress（`/jupyter/<name>`）；
- **共用一个 host**，靠 path 区分；
- rewrite-target 配合 Jupyter 的 `base_url`；
- 没有 NetworkPolicy——一个 Pod 可以访问任何其他 Pod。

### 4.3 面试常问

| 问题 | 答案 |
|---|---|
| 为什么用 path 不用子域名 | 子域名要泛解析证书与 DNS，path 只要一个证书；代价是 path 可猜 |
| Ingress 的路径匹配规则 | `Prefix` 与 `Exact`；本项目用 `Prefix` + 正则 |
| 怎么防学生访问别人的环境 | 当前防不住，需要额外鉴权（比如 Ingress 前置 auth_request） |

---

## 5. 可观测性

### 5.1 核心

| 层 | 工具 |
|---|---|
| 指标 | Prometheus + Grafana |
| 日志 | Loki / ELK；容器日志写到 stdout 由 DaemonSet 采集 |
| 链路 | OpenTelemetry / Jaeger |
| 事件 | `kubectl get events`、`EventRecorder` |

### 5.2 项目落点

- Operator 用 `record.EventRecorder` 记录事件；
- `config/prometheus/monitor.yaml` 有 ServiceMonitor（但 Kubebuilder 脚手架，未实际启用）；
- 后端用 logback 写 `dev/` 目录的日志（还被提交进了仓库）。

### 5.3 面试可以展开

> 「容器化之后，排障的方式变了：以前是登机器看日志，现在是 `kubectl describe pod` 看事件、`kubectl logs` 看输出、`kubectl exec` 进容器。教学场景还有个特殊需求——要能定位『某个学生某个时刻的环境发生了什么』，所以理想的做法是给每个 Pod 打上 `userId/courseId` 标签，日志采集时带上这些维度。」

---

## 6. 安全

### 6.1 核心

| 概念 | 说明 |
|---|---|
| RBAC | 谁能对什么资源做什么 |
| ServiceAccount | Pod 的身份 |
| PodSecurityPolicy / Pod Security Admission | 限制 Pod 的特权 |
| NetworkPolicy | 网络隔离 |
| Secret | 敏感配置（注意：默认只是 base64，不是加密） |

### 6.2 项目落点（问题清单）

| 问题 | 位置 |
|---|---|
| kubeconfig 明文入库 | `web/src/main/resources/k8s/config` |
| 管理面 SA 绑 `cluster-admin` | `deploy/clusterrolebinding.yaml`（两个仓库都有） |
| Jupyter 无 token、`--allow-root`、监听 `*` | `K8sHandleTools` 启动参数、`base-images` |
| 容器内 root 弱口令 | `base-images/Dockerfile` |
| 后端密码明文比对、JWT 密钥硬编码 | `loginController`、`JWTUtil` |
| 无 NetworkPolicy | 全集群 |

### 6.3 改进方向

```text
1. 后端用 ServiceAccount + TokenRequest 拿短期凭证，不再读 kubeconfig
2. RBAC 收窄到「只能操作本命名空间的 autoscalers」
3. Jupyter 加 token 或前置 OAuth 代理
4. 镜像以非 root 运行、只暴露需要的端口
5. 加 NetworkPolicy：学生 Pod 只能访问自己命名空间的 Service
```

---

## 7. 弹性与成本

### 7.1 核心

| 概念 | 说明 |
|---|---|
| HPA | 按 CPU/内存/自定义指标扩缩副本 |
| Cluster Autoscaler / Karpenter | 按需扩缩节点 |
| TTL 控制器 | 对象到期自动删除 |
| 空闲回收 | 检测无活动后回收 |

### 7.2 项目落点

- 没有 HPA（教学场景 CPU 长期低，HPA 会误缩）；
- 没有 TTL —— 学生不点「下课」，环境一直占资源；
- 真实需求是「空闲回收」：Jupyter 有 `/api/status` 可以看最后活动时间，Operator 可以据此回收。

**这是面试里很好的展开点**：

> 「弹性算力在这个场景里不是『按负载扩缩』，而是『按人分配 + 空闲回收』。我们做了按需拉起，没做空闲回收，所以晚上和周末会有一堆没人用的容器占着资源。如果要加，可以给 CR 加 `idleTimeoutSeconds`，Operator 定时检查 Jupyter 的最后活动时间，超时就删。」

---

## 8. 一张图串起来

```mermaid
flowchart LR
  A["声明式 API<br/>CRD + Reconcile"] --> B["调度<br/>requests/亲和/配额"]
  B --> C["存储<br/>PVC + StorageClass + subPath"]
  C --> D["网络<br/>Service + Ingress + NetworkPolicy"]
  D --> E["可观测<br/>metrics/logs/events"]
  E --> F["安全<br/>RBAC/SA/PSA/Secret"]
  F --> G["弹性<br/>HPA/TTL/空闲回收"]
```

面试时说：

> 「这套平台把 K8s 的这几个面都用到了，但每一面都只做到『能用』：声明的对象是一次的不是持续的、调度没配额、存储做了但没清理、网络没隔离、可观测只有事件、安全有明显漏洞、弹性没有回收。这也是云原生项目的常态——先跑通，再一层层补。」
