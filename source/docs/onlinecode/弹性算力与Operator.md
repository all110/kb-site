# 弹性算力与 Operator

> 讲 Go 侧：「一个 `AutoScaler` 怎么变成 Pod / Service / Ingress / 存储」。
> 代码在 `repos/autoscaler-operator`（Kubebuilder 控制器）与 `repos/voyager-manager`（admission webhook）。
> 两个仓库是**互补**关系，不是替代：一个负责「造资源」，一个负责「在造的那一刻给 Pod 挂盘」。

---

## 1. 分工：谁做什么

| 仓库 | 组件 | 职责 | 证据 |
|---|---|---|---|
| `autoscaler-operator` | `AutoScalerReconciler` + `PvcMapPvManager` | watch `AutoScaler` 与 `Pod`，**创建 Pod、Service、Ingress**，回写 `status.phase`；watch 带特定 label 的 PVC，补建 NFS subpath 型 StorageClass | `controllers/autoscaler/autoscaler_controller.go`、`pod_utils.go`、`service_utils.go`、`controllers/pvc_map_pv_manager/` |
| `voyager-manager` | admission webhook（OpenKruise 裁剪版） | Pod **创建前** mutate：注入共享卷、按需创建独立 PVC 并挂载；validate 入口存在但校验规则为空 | `pkg/webhook/pod/mutating/pod_pvc_handler.go`、`pkg/webhook/autoscaler/validating/` |

一句话区分：

```text
autoscaler-operator：把「想要的 Pod 数」变成真实的 Pod，再补 Service / Ingress / StorageClass（Reconcile 循环）
voyager-manager    ：在 Pod 真正创建的那一刻改它的 spec（挂盘、建 PVC），并把证书 / webhook 配置同步好
```

**关键事实**：`voyager-manager` 的 `pkg/controller/controllers.go` 里 `controllerAddFuncs` 是空的，`main.go` 里 `controller.SetupWithManager(mgr)` 被注释（`:216-221`）——这个二进制**只跑 webhook，不跑任何 controller**。这是它能和 `autoscaler-operator` 并存不打架的原因。

---

## 2. CRD 定义

`autoscaler-operator/api/v1/autoscaler_types.go`：

```go
type AutoScalerSpec struct {
    Replicas                   *int32                 // 期望 Pod 数（指针，可省略）
    AutoCreateService          bool
    AutoCreateIngress          bool
    PodsCreationTimeOutSeconds int
    PodTemplate                corev1.PodTemplateSpec // 直接复用 K8s 类型
    ServiceTemplate            corev1.ServiceSpec     // Go 字段名 ServiceTemplate，json 名 serviceTemplateSpec
    IngressConfig              networkv1.Ingress
}

type AutoScalerStatus struct {
    Phase        ScalerPhase // Pending | Completed（Failed 定义了但从未赋值）
    Msg          string
    PodsCreating []string
    PodsSucceed  []string
    PodsFailed   []string
    Service      string
    PodsInfo     []PodInfo   // PodName / PodIp / PodPvcs / PodSharePvcs
    Ingress      string
}
```

**没有 `minReplicas` / `maxReplicas` / `metrics` / `scaleTargetRef`**——它不是 HPA 的替代品。

**设计要点**：

- `PodTemplate` / `ServiceTemplate` / `IngressConfig` **直接复用 K8s 官方类型**，业务方（Java 后端）用官方客户端模型就能拼出来，Operator 也不需要把字段翻译一遍；
- CRD 里 `podTemplate.metadata` 带 `x-kubernetes-preserve-unknown-fields: true`，所以任意 label/annotation 都能写——这正是后端给 Pod 打 `voyager.cn/*` 注解、让 webhook 挂盘的前提；
- `Status.PodsInfo` 把「这个环境有哪些 Pod、IP 是什么、挂了哪些 PVC」都暴露出来，后端只看 `phase` 与 `podsInfo` 就够了。

> ⚠️ `replicas` 是 `*int32` 但 CRD 的 `required` 里没有它，Reconcile 里又直接 `*instanceObj.Spec.Replicas` 解引用——不传就 panic。这是真实缺陷，见 §7。

---

## 3. Reconcile 主流程

`controllers/autoscaler/autoscaler_controller.go`：

```text
入队来源：watch Pod（自定义 handler 反查所属 CR）+ watch AutoScaler；MaxConcurrentReconciles=10
事件过滤：Pod 的 controller ownerRef.Kind != "AutoScaler" 丢弃；CR phase == Completed 丢弃

Reconcile:
1. Get(CR)；NotFound → 删 expectations 后返回
2. list 属于该 CR 的 Pod（label gpu.group.v1/autoscaler-name + ownerRef 校验 + 未处于删除中）
3. phase == Completed → 只复制旧 status，跳过全部创建逻辑
4. 否则：
   4.1 SatisfiedExpectations？→ diff = len(pods) - *replicas
       diff < 0 → batchCreatePods(-diff)（上限 100，慢启动分批）
       diff > 0 → 返回 error 字符串（不删 Pod，见 §4）
   4.2 autoCreateService → Get {name}-service；NotFound → createService
   4.3 autoCreateIngress → Get {name}-ingress；NotFound → createIngress
5. calculateAutoScalerStatus：按 Pod 的 ContainersReady 分桶，
      len(succeed)+len(failed) == replicas 且 Service/Ingress 满足 → Completed，否则 Pending
6. 状态不同 → UpdateStatus（RetryOnConflict 指数退避）
7. phase == Pending → 按 PodsCreationTimeOutSeconds 算剩余时间：超时立刻重入队，否则固定 1s 重入队
```

**值得讲的实现细节**：

| 细节 | 为什么 |
|---|---|
| **Expectations（UIDTrackingControllerExpectations）** | 从 ReplicaSet controller 借鉴：建 Pod 前登记「期望建 N 个」，等 Pod 事件销账，避免 informer 缓存未同步时重复创建 |
| **同时 watch Pod** | 只看 CR 不够：Pod 变 Ready / 被删 都要触发重算。`enqueueRequestForPod` 通过 ownerRef 反查所属 CR |
| **Pending 时 1 秒重入队** | Pod 长时间 Pending 不会有事件，主动给自己排 requeue，避免「CR 建完没人管」 |
| **`BurstReplicas = 100` + 慢启动** | `SlowStartToBatchCreate` 首批 1 个、之后每次翻倍，防打爆 API Server |
| **ownerReference 级联删除** | Pod/Service/Ingress 的 ownerRef 都指向 CR，删 CR 由 K8s GC 连带清理。**没有用 finalizer**，所以删除是异步的 |
| **Phase=Completed 短路** | 环境就绪后不再做任何变更。**这是「一次性交付」语义，不是「长期自愈」语义**：Pod 挂了也不会重建 |

最后一条是关键：这个 Operator 不是 HPA 那种持续调副本，它是「按需创建环境然后保持不变」。名字叫 AutoScaler，语义是「弹性环境编排器」。

---

## 4. 扩缩容到底在哪

全仓库**没有 HPA、没有 KEDA、没有 metrics 采集**（排除 vendor 后 grep 无命中）。唯一的伸缩动作：

```go
// autoscaler_controller.go
diff := int32(len(pods)) - *expectReplicas
if err := r.batchCreatePods(req, instanceObj, int(diff)); err != nil { ... }

// pod_utils.go
if diff > 0 {
    return fmt.Errorf("expect creat pods for autoScaler: %v/%v, but diff: %v", ...)
}
```

即：**少于期望就补 Pod，多于期望只报错**。没有缩容。

`batchCreatePods` 的实现：

```text
1. diff 截断到 BurstReplicas(100)
2. expectations.ExpectCreations(key, diff)
3. batchGeneratePodNames：replicas==1 时名字固定 {CR名}-1，否则 {CR名}-{4位随机}
4. SlowStartToBatchCreate(diff, 1, fn)：首批 1，之后每批翻倍，批内 goroutine 并发 client.Create(pod)
```

**「缩容」在代码里不存在**。README 里写「若触发自动缩容或被异常删除则重新拉起」——前半句与实现不符，后半句是真的（Pod 被删后 watch 到事件会重新补齐）。

---

## 5. 存储链路：webhook + StorageClass 控制器

这是两个仓库真正配合的地方，值得完整讲一遍：

```mermaid
sequenceDiagram
  participant Java as Java 后端
  participant API as API Server
  participant OP as autoscaler-operator
  participant WH as voyager-manager webhook
  participant KUB as kubelet

  Java->>API: 创建 AutoScaler（podTemplate 带 voyager.cn/* 注解）
  API->>OP: watch 到 CR，Reconcile
  OP->>API: client.Create(Pod)（带注解）
  API->>WH: MutatingWebhook（CREATE）
  WH->>API: 若需要，Create(PVC) + JSONPatch 注入 volumes/volumeMounts
  API->>OP: watch 到新 PVC（带 voyager.cn/voyager-valid-storage-type=true）
  OP->>API: Create StorageClass {pvc名}-subpath（NFS subdir）
  KUB->>API: PVC 绑定成功 → Pod 挂载
```

**webhook 干了什么**（`pkg/webhook/pod/mutating/pod_pvc_handler.go`）：

| 注入 | 触发条件 | 行为 |
|---|---|---|
| **共享盘**（教师资源） | label `voyager.cn/auto-mount-share-pvc=true` + annotation `voyager.cn/share-pvc-names` | 挂到 `prefix-mount-path/<volumeName>`；非 `master` 的 Pod 只读 |
| **独立盘**（学生工作区） | label `voyager.cn/auto-create-pvc=true` + annotation `voyager.cn/pv-nas-name` | PVC 名 `{pod名}-pvc`，不存在就创建（默认 200Mi，RWX，StorageClass `{pod名}-pvc-subpath`），已存在则复用 |

**StorageClass 控制器**（`controllers/pvc_map_pv_manager/`）：看到带 label `voyager.cn/voyager-valid-storage-type=true` 的 PVC，若对应 `{pvc名}-subpath` 不存在就建一个 NFS subpath 型 StorageClass。NFS 参数优先从 `kube-system/cluster-config` ConfigMap 读（`nfs-server-address`），其次是 PVC 上的 annotation。

**为什么挂盘不能写进 PodTemplate**：

1. PVC 生命周期要和 Pod 解耦——学生代码和报告不能被 Pod 删除带走，下一个 Pod 要复用同一块盘；
2. 业务后端不该知道 NAS 的存储类、容量、访问模式，打注解就够；
3. 共享盘（教师只读）与独立盘（学生读写）的挂载策略不同，集中在一处处理。

**ownerRef 的一个真实缺陷**：webhook 里给 PVC 打的 ownerReference 只填了 `Controller` 与 `Name`，缺 `apiVersion`/`kind`/`uid`，apiserver 会拒绝——所以「随 Pod 级联删除 PVC」这条路径实际不通。这意味着 PVC 会一直留着，需要单独清理。

---

## 6. webhook 的准入校验

`voyager-manager` 注册了三个 handler：

| 路径 | 意图 | 现状 |
|---|---|---|
| `/mutate-pod` | 挂盘（见 §5） | 正常工作 |
| `/validate-pod` | Pod 校验 | **所有规则被注释**，只打日志然后 `allowed = true` |
| `/validate-gpugroup-domain-autoscaler` | AutoScaler 校验 | **空实现**：`allErrs := ""` 后直接放行；且大括号里调用的 `allErrs.ToAggregate()` 在 Go 里对 string 不成立，是编译级缺陷。`deploy/manifests.yaml` 里也没有这个 path 的配置，所以即使修好也不会被 apiserver 调用 |

代码里还保留着 OpenKruise 的痕迹：`pkg/webhook/autoscaler/validating/webhooks.go` 的 kubebuilder marker 是从 `PodUnavailableBudget` 抄的（`groups=policy.kruise.io, resources=podunavailablebudgets`），与实际资源无关。最新一次提交的信息也自述「目前存在问题」。

**面试怎么讲**：这个 validating webhook 是「半成品」。讲它说明你真的读过代码——「预留了准入层，但规则没写，配置也没下发」比「我们做了完整的准入校验」可信得多。

---

## 7. 已知缺陷（面试如实说）

| 缺陷 | 位置 | 后果 |
|---|---|---|
| `replicas` 未在 CRD required 中，代码直接解引用 | `autoscaler_controller.go:150` | 不传 replicas 就 panic |
| 只扩不缩 | `pod_utils.go:59-62` | 调小 replicas 只会持续报错 |
| `Completed` 是终态 | `autoscaler_controller.go:145-148`、事件处理器 | 改镜像 / 改副本 / Pod 被删都不会重建，只能删 CR 重建 |
| 成功创建从不 `CreationObserved` | `pod_utils.go:71/101-107` | expectations 只能等 5 分钟超时释放，多副本扩容被卡 5 分钟空转 |
| `isInconsistentStatus` 命名与语义相反 | `autoscaler_controller.go:258` | 返回 `DeepEqual` 却叫「不一致」，容易误读 |
| Service 满足判定误用 `AutoCreateIngress` 开关 | `autoscaler_controller.go:366-371` | Service 创建失败也可能被判满足 |
| webhook 的 ownerRef 缺三个字段 | `pod_pvc_handler.go:283-292` | PVC 不会被级联删除 |
| 3 份 CRD 同时入库，kustomization 指向最旧的 | `config/crd/kustomization.yaml` | 用旧 CRD 时 `status.podsInfo` 被 structural schema 静默裁剪 |
| `make install` / `make deploy` 不可用 | `config/*/kustomization.yaml` 引用了不存在的文件 | 只能按 `script/README.md` 手动 apply |
| 两个 manager 的 SA 都绑 `cluster-admin` | `deploy/clusterrolebinding.yaml` | 权限过度 |
| `resource_gc` 控制器未注册 | `controllers/add_controllers.go` | 命名空间级资源回收能力实际不存在 |

---

## 8. 部署形态

```mermaid
flowchart LR
  subgraph 集群
    API[API Server]
    CRD["CRD autoscalers.gpugroup.gpugroup.domain"]
    OP["extensions-controllers-deployment<br/>kube-system<br/>leader election"]
    VM["ex-manager-deployment<br/>kube-system, 2 replicas<br/>webhook :9876 (Service :443)"]
    MW["MutatingWebhookConfiguration<br/>ex-manager-mutating-webhook-configuration"]
  end
  API --> CRD
  CRD -- watch --> OP
  API -- admission --> VM
  MW --> VM
```

| 仓库 | 部署文件 | 顺序 |
|---|---|---|
| `autoscaler-operator` | `deploy/cluster-config.yaml`（NFS 地址）、`deploy/clusterrolebinding.yaml`、`deploy/autoscaler-controllers-deployment.yaml`；`config/` 是 Kubebuilder 脚手架（多处引用失效） | CRD → ConfigMap → RBAC → Deployment |
| `voyager-manager` | `deploy/secret.yaml`（证书 Secret）、`deploy/service-patch.yaml`（webhook Service 443→9876）、`deploy/clusterrolebinding.yaml`、`deploy/manifests.yaml`（两个 webhook 配置）、`deploy/patch_manifests.yaml`（namespaceSelector）、`deploy/ex-manager-deployment.yaml`（2 副本） | Secret → Service → RBAC → **webhook 配置** → patch → Deployment（配置必须先于 Deployment，否则启动时 `configuration.Ensure` 找不到配置会直接退出） |

`voyager-manager` 的证书是自签的：进程启动后生成 CA 与证书写入 Secret，再把 `caBundle` 回填到两个 webhook 配置里。

---

## 9. 面试可讲的取舍

| 问题 | 回答 |
|---|---|
| 为什么不用 Deployment 直接管 | Deployment 的语义是「长期保持 N 个副本」；我们要的是「一次性交付一个带 Jupyter 的环境，用完删掉」。CRD 把 Pod/Service/Ingress/存储打包成一个业务对象，删除时一次回收 |
| 为什么叫 AutoScaler 却不能缩容 | 名字来自项目早期（`architecuture-library` 里「容器应该怎么拉起」的调研），本意是「按需自动拉起环境」，不是「按负载调副本」。这是命名债，面试可以坦白 |
| 怎么保证不重复建 Pod | `UIDTrackingControllerExpectations` + Pod 事件销账，与 ReplicaSet controller 同款 |
| 为什么 webhook 单独一个组件 | mutating webhook 必须在 Pod 落库前生效，它的可用性要求比 controller 高（`failurePolicy: Fail` 时挂了会阻塞所有 Pod 创建），所以独立部署、2 副本、单独证书 |
| 怎么防僵尸环境 | 目前靠后端「下课」删除；**没有 TTL**，这是已知缺陷（可以设计 `spec.ttlSecondsAfterFinished`） |
| 多副本 Operator 会不会重复建 | leader election，同一时刻只有一个 leader 在 Reconcile；webhook 是无状态的多副本负载均衡 |
