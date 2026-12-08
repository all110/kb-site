# SQL 动态优化配置机制详解

> **面向简历句**：「设计 SQL 动态优化配置机制，基于执行计划拦截与智能改写优化复杂聚合、多表关联查询」
> **代码位置**：`repos/iuap-data-engine/`（engine-sql、query-engine 两个模块）+ `repos/iuap-common-core/analyze-report`
> **本文回答**：这个机制是怎么做到的——分「配置怎么存」、「怎么拦截」、「怎么改写」、「怎么落地生效」四层，每层都有代码证据。

---

## 一、整体思路（一句话）

**不靠人工改写每一条 SQL，而是：先把 SQL 解析成 AST，按一套可配置的规则（RBO）自动改写，再配合 set 参数、hint、强制索引注入，让数据库按优化后的计划执行。** 拦截靠「慢查询拦截器」，改写靠「RBO 优化器」，配置靠「SqlOptimizeConfig 表」。

---

## 二、动态优化配置表（配置层）

### 2.1 表 `SqlOptimizeConfigPO`（存什么）

| 字段 | 含义 | 作用 |
|---|---|---|
| `id` | 主键 | — |
| `ytenant_id` | 租户 | 多租户隔离 |
| `object_type` / `object_id` / `area_id` | **作用对象**：哪类对象、哪个对象、哪个区域 | 决定这条配置对哪个报表/模型生效 |
| `user_id` | **作用用户** | 可针对特定用户生效 |
| `db_daiect` | **数据库方言**（MySQL/Oracle/PgSQL/DM） | 决定用哪个方言工厂 |
| `set_statements` | set 参数（JSON，可多个用 `;` 分隔） | 会话级参数，如优化器开关 |
| `hint_setting` | hint 配置（JSON） | 按 block 别名注入 hint |
| `force_index_setting` | 强制索引（JSON） | 指定表用哪个索引 |
| `rbo_rules` | **RBO 规则开关**（JSON） | 哪条改写规则开/关 |
| `config_desc` | 配置说明 | 备注 |

**代码位置**：`iuap-common-core/core-metamodel/src/main/java/com/diwork/intelliv/workbench/auth/domain/SqlOptimizeConfigPO.java`

### 2.2 配置模型（JSON 结构）

```json
// hint_setting 字段
{ "blockAlias": "a", "hintSetting": "/*+ INDEX(a idx_name) */" }

// force_index_setting 字段
{ "tableName": "t_order", "indexs": ["idx_order_time"] }

// set_statements 字段（可多个用分号分隔）
{ "beginSetStatement": "set optimizer_switch='index_merge=off'", "endSetStatement": "" }
```

**对应类**：`query-engine/.../sql/hint/model/`（HintSettingInfo、ForceIndexInfo、SetStatementsInfo、KeyWordSettingInfo、RboRulesConfigConstant）

---

## 三、配置获取与注入（MatchSqlOptimizeConfig）

**做什么**：查询执行前，按「当前租户 + 对象 + 区域 + 用户」匹配到 `SqlOptimizeConfig`，取出 set/hint/force index/rbo 规则，注入到待执行的 SQL。

**代码**：`query-engine/.../sql/hint/MatchSqlOptimizeConfig.java`

| 方法 | 作用 |
|---|---|
| `getSetStatements` | 解析 set 参数（支持单个 / 分号分隔多个） |
| `getForceIndexSettings` | 解析强制索引，按表名聚合索引集合 |
| `getForceIndexes`（推测） | 把 force index 注入到表源 |
| `SQLHintSettingVisitor` | 按 block 别名注入 hint 注释 |
| `SQLKeyWordSettingVisitor` | 注入关键字设置 |
| `SQLForceIndexSettingVisitor` | 注入强制索引 |

**关键**：这些 visitor 都是 Druid AST visitor——**改的是 AST 节点，不是字符串**，所以改完还能再正确打印回 SQL。

---

## 四、执行计划拦截（拦截层）

### 4.1 慢查询拦截器 `IntellivSlowInterceptor`

**做什么**：HTTP 请求进来时按 URI 前缀判断是否需要追踪，需要则初始化一个 `InstrumentationProcess`（执行轨迹），请求结束收集耗时/执行信息。

**代码**：`iuap-common-core/analyze-report/.../anareport/interceptor/IntellivSlowInterceptor.java`

**要点**：
- 跳过 `ASYNC` 二次派发，避免重复记录；
- 跳过 `isAutoRequest` 自动请求；
- 非导出请求 → 记录为「轨迹请求」；
- 配合 `statusreport.slow.trace` 的 `InstrumentationProcess` 做步骤级追踪。

### 4.2 拦截后干嘛（联动）

拦截器只负责「发现慢请求」；**真正改写靠下一节的 RBO**。慢请求被识别后，SQL 会走一遍 `SqlParserFacade` → RBO 改写 → 重新生成 SQL 执行。

---

## 五、智能改写：RBO 优化器（核心）

### 5.1 模块位置

`engine-sql/src/main/java/com/diwork/intelliv/engine/sql/optimize/rbo/`

```
rbo/
├── factory/         多方言优化工厂
│   ├── ISqlOptimizeFactory
│   ├── DefaultSQLOptimizeFactory
│   ├── MySQLOptimizeFactory
│   ├── OracleOptimizeFactory
│   ├── PgSQLOptimizeFactory
│   └── DmSQLOptimizeFactory
├── processor/       规则处理器（对整条语句执行一类优化）
│   ├── StatementProcessor（接口）
│   ├── SQLCondExprDedupProcessor      条件去重
│   ├── SQLFilterPushDownProcessor     过滤下推
│   ├── SQLGroupByItemTrimProcessor    GroupBy 项裁剪
│   ├── SQLLeftJoinTrimProcessor       Left Join 裁剪
│   ├── SQLSelectAllTrimProcessor      SELECT * 裁剪
│   ├── SQLSubQueryTrimProcessor       子查询裁剪
│   ├── SQLTrimSelectItemProcessor     SELECT 项裁剪
│   └── SQLUnionSelectItemUnifyProcessor UNION 项统一
├── visitor/         具体 AST 改写访问器
│   ├── optimize/    SQLFilterCondPushDownVisitor、SQLSubQueryTrimVisitor、
│   │                SQLLeftJoinTrimVisitor、SQLTrimSelectRelVisitor、
│   │                SQLForceIndexSettingVisitor、SQLHintSettingVisitor、
│   │                SQLKeyWordSettingVisitor、SQLInExprSplitVisitor、...
│   ├── base/        SQLBloodRelVisitor（血缘）、SQLEnableOptimizeCheckVisitor（可优化性检查）、SQLExprReplaceVisitor
│   └── substract/   SQLIdentifierPropertyExprVisitor、SQLSubSelectQueryAtomicExprVisitor
├── druid/           SqlParserFacade（AST 解析封装）
├── entity/          中间结构：SQLAggrRelGraph（聚合关系图）、SQLRelItem、BloodRelInfo、IndexScanInfo...
├── enums/           SqlOptimizeFactoryEnums、JoinTypeEnums、UnionTypeEnums、CondOperatorEnums
└── utils/           SQLOptimizeUtils、BloodRelUtils、SQLPrintUtils
```

### 5.2 改写流程（一条 SQL 怎么被优化）

```mermaid
flowchart LR
    A[原始 SQL] --> B[SqlParserFacade 解析成 Druid AST]
    B --> C[SQLEnableOptimizeCheckVisitor<br/>检查是否允许优化]
    C --> D{按方言选工厂<br/>SqlOptimizeFactoryEnums}
    D --> E[MySQL/Oracle/PgSQL/DM/Default 工厂]
    E --> F[处理器链 StatementProcessor]
    F --> F1[过滤下推 SQLFilterPushDown]
    F --> F2[子查询裁剪 SQLSubQueryTrim]
    F --> F3[Left Join 裁剪 SQLLeftJoinTrim]
    F --> F4[Select 项裁剪 SQLTrimSelectItem]
    F --> F5[GroupBy 项裁剪 SQLGroupByItemTrim]
    F --> F6[UNION 项统一]
    F --> F7[条件去重 SQLCondExprDedup]
    F --> F8[SELECT * 裁剪 SQLSelectAllTrim]
    F --> G[注入 set/hint/force index<br/>MatchSqlOptimizeConfig]
    G --> H[AST 打印回 SQL]
    H --> I[执行优化后的 SQL]
```

### 5.3 关键规则逐个讲（面试讲法）

**① 过滤下推（SQLFilterCondPushDown）**
把 WHERE 里能下推的过滤条件，从外层压到内层子查询 / 表源上，让数据库先过滤再关联，减少 join 中间结果。

```java
// SQLFilterPushDownProcessor → SQLFilterCondPushDownVisitor
// 依据：BloodRelInfo 判断条件属于哪个表，能下推就替换进子查询
```

**② 子查询裁剪（SQLSubQueryTrim）**
`SQLSubQueryTrimVisitor` 分析子查询里哪些字段/表真的被外层用到，把用不到的裁剪掉。**这就是「复杂多表关联查询」优化的主力**——外层 JOIN 一个大子查询，但只用到其中两张表，就把其他表去掉。

**③ Left Join 裁剪（SQLLeftJoinTrim）**
某个 LEFT JOIN 的表，如果外层根本没引用它的字段，就把它剪掉——**这是「多表关联」里最容易省的一刀**，join 少了，成本明显下降。

**④ Select 项裁剪（SQLTrimSelectRel）**
SELECT 里没被使用的表达式项去掉，减少传输与计算。

**⑤ GroupBy 项裁剪（SQLGroupByItemTrim）**
GROUP BY 里冗余的列去掉。

**⑥ UNION 项统一（SQLUnionSelectItemUnify）**
UNION 各分支的 SELECT 项列数/顺序对齐，避免数据库报错或隐式转换。

**⑦ 条件去重（SQLCondExprDedup）**
WHERE / JOIN ON 里重复的条件合并。

**⑧ IN 表达式拆分（SQLInExprSplitVisitor）**
大 `IN (...)` 拆成多个小 IN，避免驱动端参数上限 / 超长 SQL。

### 5.4 聚合关系图（SQLAggrRelGraph）

优化器用 `SQLAggrRelGraph` 记录每个表达式属于哪个表源（root 上下文 / inner 上下文、where/join 条件），支撑裁剪决策：

```java
public class SQLAggrRelGraph {
    Map<SQLExpr, SQLExprRelItem> allSQLExprItemMap;  // 表达式 → 归属表源
    List<SQLExprRelItem> rootContext;                 // 外层引用
    List<SQLExprRelItem> innerContext;                // 内层定义
}
```

**一句话**：先建「表达式 → 表」的归属图，再据此决定哪些表/字段能删。

---

## 六、多方言适配（为什么有 5 个工厂）

| 工厂 | 对应数据库 | 差异点 |
|---|---|---|
| `MySQLOptimizeFactory` | MySQL | force index、hint 语法、`optimizer_switch` |
| `OracleOptimizeFactory` | Oracle | hint（如 `/*+ INDEX */`）、`dbms_xplan` |
| `PgSQLOptimizeFactory` | PostgreSQL | `set enable_...=off`、无 force index |
| `DmSQLOptimizeFactory` | 达梦 | 兼容 Oracle 语法 |
| `DefaultSQLOptimizeFactory` | 其他 | 通用兜底 |

**代码**：`engine-sql/.../rbo/factory/` + `engine-sql/.../sql/dialect/{dm,oracle,pg,mysql}`（自定义 parser/visitor）

---

## 七、执行计划（EXPLAIN）层面

`SqlQueryStatementCallback` / `SqlUtil` 里有 EXPLAIN 相关处理——**改写前/后可以跑 EXPLAIN 对比**，确认改写确实改变了执行计划（比如走了 force index、减少了 join）。这对应简历里「基于执行计划拦截」的落点：拦截慢查询 → 看计划 → 命中配置 → 改写 → 再验证。

---

## 八、简历/面试口径

**怎么讲这段（口播，口语化）**：

> 这个机制是给「报表慢查询」做的。思路是不靠人肉改 SQL，而是**先解析成语法树，按一套可配置的规则自动改写**。
>
> 具体分三层：**配置层**有一张表，按「租户 + 报表对象 + 数据库方言」存规则——比如哪条 SQL 用哪个 set 参数、给哪张表强制索引、哪些改写规则开或关；**拦截层**有慢查询拦截器，识别慢请求；**改写层**是 RBO 优化器，把 SQL 解析成 AST，按方言选对应的优化工厂，跑一串规则——过滤下推、子查询裁剪、**Left Join 裁剪**、SELECT 项裁剪、条件去重、大 IN 拆分。改完再把 AST 打印回 SQL 执行。
>
> 其中最值钱的一刀是 **Left Join 裁剪**和**子查询裁剪**——外层 join 了一大堆表但根本没用到的，直接剪掉，多表关联的成本一下子就下来了。复杂聚合也有对应的聚合关系图，先建「表达式归属哪张表」的图，再决定哪些能删。

**被追问的准备**：

| 追问 | 答法 |
|---|---|
| 为什么用 RBO 不用 CBO？ | 报表 SQL 是我们生成的，结构可控；规则改写确定性强、可验证，适合已知的坏模式；CBO 是数据库内部的事，我们做的是生成侧优化 |
| 怎么保证改写后结果一致？ | 改写只做「裁剪未用字段/表、下推条件、去重」，不改变语义；配合单测 + EXPLAIN 对比验证 |
| force index 会不会写死坏计划？ | 按对象+方言配置，可开可关；`rbo_rules` 字段就是规则开关 |
| 这层和数据库自带优化器什么关系？ | 数据库优化器针对通用 SQL，我们是针对自家报表生成的 SQL——知道它长什么样、坏在哪，规则更有针对性 |
| 拦截到慢查询之后怎么定位？ | `IntellivSlowInterceptor` + 执行报告（12 类诊断词条里有「各阶段耗时、SQL 解析错误、性能分析」） |

---

## 九、来源

- 配置表：`iuap-common-core/core-metamodel/.../auth/domain/SqlOptimizeConfigPO.java`
- 配置获取/注入：`iuap-data-engine/query-engine/.../sql/hint/MatchSqlOptimizeConfig.java`、`hint/model/*`
- RBO 优化器：`iuap-data-engine/engine-sql/.../sql/optimize/rbo/`（factory / processor / visitor / entity / enums / utils）
- 拦截器：`iuap-common-core/analyze-report/.../anareport/interceptor/IntellivSlowInterceptor.java`
- EXPLAIN：`query-engine/.../query/datasource/executor/SqlQueryStatementCallback.java`、`query-engine/.../queryengine/util/SqlUtil.java`
- 执行报告：`iuap-common-core/analyze-report/.../anareport/enums/AnalyzeReportItemCodeEnum.java`（12 类诊断词条）
