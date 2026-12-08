# K8s 容器编排与异步任务

> 这是这个项目里最值得讲的部分，也是你主要经手的部分：**后端如何用 Java 客户端操作自定义资源，如何用线程池把「拉起容器」变成异步任务，如何用数据库状态机表达进度**。
> 代码都在 `repos/onlinecode-backend`：
> `service/.../autoscaler/K8sHandleTools.java`（523 行）、`service/.../autoscaler/AutoscalerService.java`（456 行）、
> `service/.../task/TaskProcessor.java`（394 行）、`domain/.../entity/AutoScaler/`（30 个 CRD 模型类）。

---

## 1. 分层：谁调谁

```mermaid
flowchart TB
  C["AutoScalerController / TrainPlatController<br/>HTTP 入口"] --> S["AutoscalerService<br/>业务状态机"]
  S --> T["TaskThreadPool<br/>异步执行"]
  T --> P["TaskProcessor<br/>真正调 K8s + 回写 DB"]
  P --> K["K8sHandleTools<br/>K8s 客户端封装"]
  K --> API["CustomObjectsApi / CoreV1Api"]
  S --> M["AutoscalerMapper<br/>autoscalers / autoscaler_namespace"]
  P --> M
```

**为什么分层这么切**：

- Controller 只做参数转换（`userId + courseId → userCourseName`），没有任何判断；
- `AutoscalerService` 是**业务状态机**：判断「能不能创建」「是不是重复请求」，决定走哪个任务；
- `TaskProcessor` 是**执行体**：调用 K8s、轮询状态、回写数据库，全部在线程池里跑；
- `K8sHandleTools` 是**唯一出口**：所有 K8s API 都在这里，方便统一处理异常和客户端配置。

---

## 2. K8s 客户端封装（`K8sHandleTools`）

### 2.1 客户端构建

```java
public ApiClient getApiClient(String kubeConfigPath) {
    ApiClient client = ClientBuilder.kubeconfig(
        KubeConfig.loadKubeConfig(new ReadFileUtil().readResourceFile("k8s/config"))
    ).build();
    Configuration.setDefaultApiClient(client);   // 设为全局默认
    return client;
}
```

三个事实：

1. **参数 `kubeConfigPath` 没有被使用**——固定读 classpath 上的 `k8s/config`。这是为了兼容旧的调用签名（`env.getProperty("k8s.config")` 传进来但忽略）；
2. `k8s/config` 是一份**完整的 kubeconfig，内嵌客户端证书与私钥**，被提交进了 git（安全问题，见 §6）；
3. `Configuration.setDefaultApiClient(client)` 是全局副作用：每次调用都重设一遍，算是个小性能浪费，但能保证所有 API 对象用同一个客户端。

### 2.2 方法清单

| 方法 | K8s 操作 | 用途 |
|---|---|---|
| `getAutoScalerConf(Autoscaler)` | — | **组装 CR 对象**（见下节） |
| `createCustomObject(client, cr)` | `createNamespacedCustomObject` | 创建实验环境 |
| `deleteNamespacedObject(client, cr)` | `deleteNamespacedCustomObject` | 删除实验环境 |
| `getCustomObjectStatus(client, autoscaler)` | `getNamespacedCustomObjectStatus` | 读 `status.phase` |
| `getCustomObjectStatusSimple(client, userCourseName)` | 同上（按名拼） | 简化版，名字不带随机后缀，会 404 |
| `getCustomObject(client, userCourseName)` | `getNamespacedCustomObject` | 同上问题 |
| `listCustomObject(client)` | `listNamespacedCustomObject` | 列全部环境（namespace 硬编码 `test-scaler`） |
| `createNamespace(client, name)` | `CoreV1Api.createNamespace` | 建课程命名空间 |
| `deleteAllAutoscaler(client, ns)` | `deleteCollectionNamespacedCustomObject` | 清空命名空间内所有环境 |
| `getNamesapcePod(client, ns)` / `getAllPodList(client)` | `listNamespacedPod` / `listPodForAllNamespaces` | 运维排查用 |

**没有 PVC 相关方法**：卷的挂载由 `voyager-manager` 的 mutating webhook 完成（见「弹性算力与 Operator」），后端只管在 Pod 上打注解。
`domain/.../AutoScaler/DomainGpugroupGpugroupV1AutoScalerSpecPodTemplateSpecVolumes*.java` 这些类存在，但组装代码整段注释掉了——设计演进过。

### 2.3 CR 的组装（核心方法）

```java
public DomainGpugroupGpugroupV1AutoScaler getAutoScalerConf(Autoscaler autoscaler) {
    // 1. podTemplate
    DomainGpugroupGpugroupV1AutoScalerSpecPodTemplate podTemplate =
        new DomainGpugroupGpugroupV1AutoScalerSpecPodTemplate(
            createAutoScalerSpecPodTemplateMetedata(name),
            createAutoScalerSpecPodTemplateSpec(name, image));
    // 2. serviceTemplateSpec
    // 3. ingressConfig
    // 4. spec = new Spec(true, true, ingressConfig, podTemplate, 100, 1, serviceTemplate)
}
```

`createAutoScalerSpecPodTemplateSpec` 里最关键的一段是 **container args**：

```java
container_args.add(
  "export PATH=/root/miniconda3/lib/:$PATH && export PATH=/root/miniconda3/share/:$PATH && export PATH=/root/miniconda3/bin/:$PATH"
+ " && jupyter-lab --allow-root --ServerApp.base_url=/jupyter/" + name + " && sleep 99999999");
```

三个细节：

1. **`--ServerApp.base_url=/jupyter/<name>`**：JupyterLab 默认把静态资源挂在 `/`，放在 Nginx 子路径下会 404。设了 `base_url`，它才知道自己的前缀；
2. **`&& sleep 99999999`**：Jupyter 是前台进程，但项目希望容器「一直活着」——即使 Jupyter 挂了，容器也不能退出（否则 K8s 会重启、状态反复）。这是用 sleep 兜住；
3. **`PATH` 里三个 miniconda 目录**：镜像里 Python 环境在 miniconda 下，`jupyter-lab` 的可执行文件不在默认 PATH。

`createAutoScalerSpecIngressConfig` 里的 Ingress：

```java
annotations.put("nginx.ingress.kubernetes.io/rewrite-target", "/jupyter/" + name + "/$2");
paths1.setPath("/jupyter/" + name + "(/|$)(.*)");
paths1.setPathType("Prefix");
rules1.setHost("www.voyager-alpha.com");
```

正则路径 + 捕获组 `$2`：把 `/jupyter/<name>/lab` 改写成 `/lab`，再由 Jupyter 用 `base_url` 接住。
**host 是硬编码**的——所有课程共用一个域名，靠 path 区分学生。

---

## 3. 业务状态机（`AutoscalerService`）

### 3.1 容器状态

`Constants.AutoscalersDef`：

```java
String STATUS_ERROR         = "Error";
String STATUS_DELETED       = "Deleted";
String STATUS_CREATING      = "Creating";
String STATUS_CREATE_FAILED = "Createfailed";
String STATUS_COMPLETED     = "Completed";
String STATUS_PENGING       = "Pending";
String STATUS_DELETE_FAILED = "Deletefailed";
```

发出一股「拼写错误」的味道（`PENGING`），但这是真实代码。

### 3.2 创建的分支

```java
public String createAutoscaler(String userCourseName, int courseId, String image) {
    Namespace ns = autoscalerMapper.getNamespaceByCourseId(courseId);
    if (ns == null) return "没有该课程下的命名空间，创建失败";
    if (ns.getNamespaceStatus().equals(Completed)) return "该课程下的命名空间没有创建完成";  // ← 逻辑写反

    Autoscaler a = autoscalerMapper.getAutoscalerById(userCourseName);
    if (a != null) {
        switch (a.getStatus()) {
          case Error / Createfailed → 提示删除后重建
          case Creating / Pending / Completed → "容器已被创建"
          case Deleted → doCreate(..., created=true)
        }
    } else {
        doCreate(..., created=false);
    }
}
```

**这是整个模块最核心的逻辑**：用数据库里的状态做幂等——同一个学生重复点「进入实验」，不会创建第二个环境。

**两个缺陷**：

1. 命名空间状态判断写反（`Completed` 时返回「没有创建完成」）——如果命名空间已经建好，反而创建不了容器；
2. `Error / Createfailed` 两个状态直接拒绝，不自动清理——用户必须先点「删除」再点「创建」，体验很别扭。

### 3.3 删除

```java
public String deleteInstance(String userCourseName) {
    Autoscaler a = autoscalerMapper.getAutoscalerById(userCourseName);
    if (STATUS_DELETED.equals(a.getStatus())) return "容器已被删除，请勿再次删除";
    doDelete(userCourseName);   // → 线程池 DeleteInstaceTask
}
```

注意：`a` 为 null 时会 NPE——`deleteInstance` 没有判空，而 `deleteInstanceSimple` 判了。

---

## 4. 异步任务（`task/` 与 `TaskProcessor`）

### 4.1 任务清单

| 任务类 | 执行体 | 状态 |
|---|---|---|
| `CreateAutoscalerTask` | `TaskProcessor.createInstance` | 正常 |
| `CreateAutoscalerTaskSimple` | 调用被注释 | **空壳**，接口返回成功但什么都不做 |
| `DeleteInstaceTask` | `TaskProcessor.deleteInstance` | 正常 |
| `DeleteInstaceTaskSimple` | 调用被注释 | **空壳** |
| `CreateNamespaceTask` | `TaskProcessor.createNamespace` | 正常 |
| `DeleteNamespaceTask` | `TaskProcessor.deleteNamespace` | 正常 |

所有任务继承 `common/task/BaseTask`：

```java
public abstract class BaseTask implements Task {
    public abstract void doTask();
    @Override public void run() {
        try { beforeTask(); doTask(); }
        finally { afterTask(); }   // 记录耗时
    }
}
```

任务里用 `BeanUtil.getBean(TaskProcessor.class)` 拿 Spring 容器里的实例——因为任务是 `new` 出来的，不是注入的。

### 4.2 线程池

`common/config/CommonBeanFactory` 从 `application.yml` 读参数构造：

```yaml
thread:
  pool:
    open: true
    corePoolSize: 50
    maximumPoolSize: 100
    keepAliveTime: 3
    threadQueueSize: 2000
```

`TaskThreadPool extends ThreadPoolExecutor`，重写 `execute/submit` 打日志，`before/afterExecute` 回调任务的钩子。
拒绝策略 `TaskRejectedHandler` **只打 error 日志，丢弃任务**——队列满时任务静默丢失，数据库状态永远停在 `Creating`。

### 4.3 `createInstance` 的完整流程

```text
1. getAutoScalerConf → createCustomObject
   异常 → autoscalers.status = Createfailed → return
2. while (phase != Completed) {
       status = getCustomObjectStatus(...)
       if (elapsed > 400_000ms) break;     // int time = 400000
       sleep(500);
   }
3. autoscalers.status = status.getPhase()
   autoscalers.autoscaler_ip = "172.20.136.194/jupyter/" + autoscalerName   // 硬编码
```

**必须能讲清楚的三点**：

1. **为什么在线程池里轮询**：不能在 HTTP 线程里等（400 秒早就超时了），所以接口立即返回、状态靠轮询；
2. **为什么超时 400 秒**：Pod 拉起偶尔会卡在拉镜像上，400 秒给足余量；但**超时后的处理是错的**——`break` 之后仍然写状态和 IP，用户会拿到一个连不上的地址；
3. **为什么轮询 500ms 一次**：`getCustomObjectStatus` 是 K8s API 调用，1000ms 太慢、100ms 太快，500ms 是折中。但这意味着**每个正在创建的环境占一个线程，每 500ms 打一次 API Server**——50 个并发创建就会持续产生 100 QPS 的 API 调用。

**更好的做法**（面试可以讲）：不轮询，改成 watch（`CustomObjectsApi.listNamespacedCustomObjectWithHttpInfo` 的 `watch=true`）或让 Operator 反过来通知后端（回调 / 消息队列）。这也解释了为什么 `RequestsService` 与 `requests` 表被设计出来——原本想做幂等的回调状态同步，但没做完。

### 4.4 `deleteInstance`

```text
1. getAutoScalerConf → deleteNamespacedObject
2. 成功：status=Deleted, name="", ip="", image=""
3. 失败：autoscalerUpdate.setStatus(Deletefailed);
        autoscalerMapper.updateAutoscaler(autoscaler);   ← 传了旧对象
```

第 3 步的 bug：`autoscalerUpdate` 修改后没有提交，提交的是没改过的 `autoscaler`，所以失败状态根本没写进库。
另外 `deleteNamespacedCustomObject` 传的 `propagationPolicy="propagationPolicy_example"`、`dryRun="dryRun_example"` 是生成器占位符，未替换。

### 4.5 命名空间任务

`createNamespace`：

```java
V1Namespace ns = k8sHandleTools.createNamespace(client, namespace.getNamespaceName());
String status = ns.getStatus().getPhase();   // 正常是 "Active"
autoscalerMapper.updateNamespace(namespace2); // namespace_status = status
```

命名规则在 `AutoscalerService.doCreateNamespace`：

```java
"teacher-" + teacherId.toLowerCase() + "-course" + courseId
```

异常只 `logger.error`，状态停在 `Creating`（没有写 `Createfailed`）——用户会一直看到「创建中」。

`deleteNamespace`（设计意图已写在注释里）：

> 并不会删除命名空间，只是将命名空间下的各种资源清空

```text
deleteAllAutoscaler(namespace)   → deleteCollection 删 CR + 删 autoscalers 表
deleteOtherObject(namespace)     → 空方法（未实现）
namespace.setNamespaceName("Deleted");   ← 写错字段
```

**为什么不真删 Namespace**：Namespace 删除是异步的（卡在 finalizer 上很常见），而且重建成本高（配额、角色绑定都要重配）。所以选择「清空内容、标记状态」。

---

## 5. 状态一致性：三份真相对账

系统里同一件事有三份记录：

| 真相 | 位置 | 什么时候更新 |
|---|---|---|
| 业务状态 | `autoscalers.autoscaler_status` | 创建成功后 `Creating`，任务执行后改为 `Completed/Createfailed/Deleted` |
| K8s 状态 | `AutoScaler.status.phase` | Operator 在 Reconcile 里算出来 |
| 实际资源 | Pod / Service / Ingress | K8s 自己维护 |

对账靠 `TaskProcessor` 的轮询：**K8s 状态 → 业务状态**单向同步。
没有反向对账（业务说 `Completed` 但资源没了，系统不知道），也没有定时巡检。
这是技术债里最值得讲的一条——「如果让你改进，你会加一个定时对账任务，扫 `autoscalers` 表里所有非终态记录，逐个查 K8s」。

---

## 6. 安全与运维问题（面试如实说）

| 问题 | 位置 | 影响 |
|---|---|---|
| kubeconfig 明文入库 | `web/src/main/resources/k8s/config` | 任何拿到仓库的人都能以该 ServiceAccount 操作集群 |
| `getApiClient` 参数被忽略 | `K8sHandleTools.java:238` | 多集群场景下无法切换 |
| 硬编码访问地址 `172.20.136.194` | `TaskProcessor.java:194` | 换环境后地址失效 |
| 硬编码 Ingress host | `K8sHandleTools.java:230` | 多租户域名无法扩展 |
| 硬编码 namespace `test-scaler` | `K8sHandleTools.java:292/319/390` | 列表/简化查询固定查一个命名空间 |
| 任务拒绝即丢弃 | `TaskRejectedHandler` | 队列满时任务静默失败 |
| 没有 TTL | 全链路 | 学生不点「下课」环境就一直占资源 |
| 没有对账 | 全链路 | 状态与真实资源可能长期不一致 |

> 这些不是「我们做得不好」，而是「它是个真实的、跑过一段时间的教学项目」。面试讲技术债比讲完美设计更可信。

---

## 7. 一页纸总结

```text
HTTP 接口（Controller）
  → 业务状态机（AutoscalerService）判断能否创建、是否重复
  → 写库（status=Creating）
  → 线程池（核心 50 / 最大 100 / 队列 2000）
  → 执行体（TaskProcessor）：调 K8s 建 CR → 每 500ms 查 status → 写回 DB
  → Operator 负责把 CR 变成 Pod/Service/Ingress（含 webhook 挂盘）
  → 前端每秒查一次业务状态，拿到 IP 塞 iframe
```
