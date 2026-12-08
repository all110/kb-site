# 专题：count 与 total 互斥优化

> 面试题库里那句话——「`count` 和 `total` 是互斥优化：如果合计查询本身能算出行数（`isCalcTotalCount`），就不再单独发 `COUNT(1)`」——展开就是本篇。
> 回答三个问题：**为什么合计查询能算出行数**、**count 和 total 各自怎么实现**、**这条优化有哪些坑**。
> 代码基线：`repos/iuap-data-engine/calc-engine`，引用位置写到类名 + 方法名，可对照源码复核。
> 口径：本篇是代码走读，不是本人设计；「为什么这么写」只给代码能自证的推理。
> 相关：[查询编排：处理器链与派生查询](查询编排-处理器链与派生查询.md)（派生查询全景）、[面试题库：数据引擎](面试题库-数据引擎.md)（本题的出处）、[面试问答-引擎进阶](面试问答-引擎进阶.md)（一次查询几条 SQL）。

---

## 0. 一句话结论

> 分页要总数（`PagerDescriptor.withTotalCount`）时不一定非得再发一条 `COUNT(1)`。**如果这次查询是「明细查询 + 明细小计」**，小计合计那条 SQL 本来就要把 WHERE 过滤后的明细全量扫一遍做聚合——引擎在这条 SQL 的投影里顺手塞一个 `count(1) AS ia_total_count_code`，结果回来把这一列求和，就是总行数。省掉的那条 `COUNT(1)` 是一次完整的主查询扫描（含排序、临时表、多表 join），在宽表或数据权限复杂的报表上往往就是最慢的那一条。

三个前提记住：

1. **只有「明细小计」能顺带算**。聚合小计、交叉表列维度、科目树 rollup、NCC 环境、分析参数 `calTotalWithoutPage=1` 都一律回退成独立 `COUNT(1)`。
2. **真正的拦截点在处理器 guard 里，不在上下文创建**。`prepareEngineContext` 里 `countContext` 其实照建不误（判定发生在 `setCalcTotalCount` 之前），拦住 SQL 的是 `PageCountQueryMainProcessor` 开头的 `isCalcTotalCount()` 判断。
3. **总数有多条来源，互斥只是其中一种**。合计顺带带出 → `countCache` → count 子流程 → 主流程兜底再查一次（这是修 bug 加的第 4 条）。

---

## 1. 两个派生流程各自怎么实现

### 1.1 先看全貌：谁触发、谁执行、写哪个字段

```mermaid
flowchart TD
  A["StandardFlowExecutor.exec(QuerySchemaParam)"] --> B["prepareEngineContext"]
  B --> C["主 EngineContext（ProcessorType.main 或 empty）"]
  B --> D["pageCountContext（ProcessorType.count）"]
  B --> E["totalContext（ProcessorType.total）"]

  C --> F["realExec：按 ProcessorType 并行跑处理器"]
  F --> G["PageCountQueryMainProcessor<br/>{main, empty}"]
  F --> H["TotalQueryMainProcessor<br/>{main, empty}"]
  F --> I["MainQueryProcessor<br/>{main, prerow}"]

  G -->|"sd.query(pageCountContext)"| D
  D --> J["PageCountQueryProcessor<br/>{count}"]
  J --> K["QueryActionFactory.getAction(ctx).getRowsCount()"]
  K --> L["CommonSqlCreator.getSelectSql4Count<br/>COUNT(1) 包住查询块"]

  H --> M["TotalResultExecUtils.getTotalResult<br/>（含合计值缓存）"]
  M --> N["TotalQueryMainProcessor 内部<br/>sd.query(totalContext)"]
  N --> E
  E --> O["TotalQueryProcessor<br/>{total}"]
  O --> P["queryTotalData4Table<br/>合计 SQL"]
  P --> Q["calcTotalCount：对 ia_total_count_code 列求和"]
```

要点：**count 和 total 的派生上下文都不是被顶层 `realExec` 直接派发的**，而是由主流程里的 `PageCountQueryMainProcessor` / `TotalQueryMainProcessor` 各自 `sd.query(派生上下文)` 再进一次 `StandardFlowExecutor`。所以它们是「主流程处理器内部的嵌套查询」，只是和主查询并行跑——这也是「一次报表在数据库侧看到 4 条 SQL 同时跑」的来源。

### 1.2 count 的实现

入口处理器 `PageCountQueryMainProcessor`（`@QryProcessor({main, empty})`）：

```java
// 六个条件任一命中就直接返回，不发 COUNT
if (pagerDescriptor == null
        || !pagerDescriptor.isWithTotalCount()
        || context.getPageCountContext() == null
        || (!isProcedureModel && empty(dataBaseDescriptors) && !pagerDescriptor.isOnlyCount())
        || context.isNeedMemoryPage()
        || context.getTotalResultExecParam().isCalcTotalCount()) {   // ← 互斥在这里
    return;
}
// ① 先查总数缓存（key = QueryExtendParam.tempTableName）
Integer count = cacheKey != null ? countCache.getIfPresent(cacheKey) : null;
if (count != null) { finalDataResult.setTotalCount(count); return; }
// ② 参数 sortCalInCount=true 时，把排序描述器另存到 pageSortDescriptor——排序本身仍然摘掉，
//    但排序里引用的关联档案/计算字段仍会被前置处理器识别、在 count SQL 里照样推导出来
if (param("sortCalInCount") == true) pageCountContext.setPageSortDescriptor(pageCountContext.getSortDescriptor());
// ③ 把排序摘掉：ORDER BY 对 COUNT 无意义，还常导致临时表
pageCountContext.setSortDescriptor(null);
pageCountContext.getAllDescs().removeAll(所有 SortDescriptor);
// ④ 标记线程上下文 COUNT_QUERY_FLAG，进 count 子流程
int rowsCount = sd.query(pageCountContext).getOriginTotalCount();
if (rowsCount == -1) return;                 // 接口元数据无法计数
finalDataResult.setTotalCount(rowsCount);
```

`count` 子流程里只有 `PageCountQueryProcessor`（`@QryProcessor(count)`）一个处理器，它做三件事：

```java
if ((!isProcedureModel && empty(dataBaseDescriptors)) || context.isNeedMemoryPage()
        || context.getTotalResultExecParam().isCalcTotalCount()) return;   // 同一道互斥 guard
if (countCache 命中) { setTotalCount; return; }
if (finalDataResult.getOriginTotalCount() > -1) return;   // 合计流程已经写过了
InvocationInfoProxy.setCtx(REST_COUNT_NOT_QUERY, TRUE);   // 接口元数据不单独发请求
int rowsCount = QueryActionFactory.getAction(context).getRowsCount();
finalDataResult.setTotalCount(rowsCount);
if (rowsCount == -1) return;
if (cacheKey != null) countCache.put(cacheKey, rowsCount);
```

SQL 这一层在 `CommonSqlCreator#getSelectSql4Count`：

```java
QrySchemaBlock countSchemaBlock = new QrySchemaBlock();
countSchemaBlock.addField(new FormulaField("COUNT(1)", true, DataType.NUMBER, "count"));  // SELECT COUNT(1)
countSchemaBlock.setFrom(createQryBlock(context, false));   // FROM 主查询块（needPage=false，不分页）
removeOrder(countSchemaBlock);                              // 递归摘排序，但 limit != null 的层保留
```

`removeOrder` 只在 `getLimit() == null` 时清排序——带 limit 的层排序决定截取哪批数据，去了总数就错。这条很容易被追问。

### 1.3 total 的实现

入口处理器 `TotalQueryMainProcessor`（`@QryProcessor({main, empty})`）：

```java
if (engineContext.isNeedMemoryPage()) return;
EngineContext totalContext = engineContext.getTotalContext();
if (totalContext == null) return;
if (totalDescriptor == null || empty(totalInfos)) return;

totalContext.getTotalResultExecParam().setTotalCacheKey(cacheKey);   // key 同样是 tempTableName
preProcess(totalContext);                                            // 小计表达式替换描述器
TotalResult totalResult = TotalResultExecUtils.getTotalResult(totalContext, finalDataResult);
finalDataResult.addTotalData(totalResult, totalContext.isPivot());

// 互斥的补丁：合计值缓存命中 ⇒ 合计 SQL 根本没跑 ⇒ 总数不会被带出来
if (engineContext.getTotalResultExecParam().isCalcTotalCount()
        && finalDataResult.getOriginTotalCount() < 0) {
    Integer count = countCache.getIfPresent(cacheKey);
    if (count != null) finalDataResult.setTotalCount(count);
    else fallbackQueryTotalCount(engineContext, finalDataResult);     // 兜底再跑一次 count 子流程
}
```

往下是 `TotalResultExecUtils`：

- `getTotalResult` → `CacheUtils.getLocalCache(cacheKey, "合计值", TotalResultCache, ...)`，导出场景用另一个缓存池；
- `fetchTotalResult` → `needMultiQuery(allDescs)` 为 true 时 `sliceContext` 按小计类型/聚合/特征/表达式拆成多个上下文并行查，否则单条；
- `queryTotalData` 是真正拼 SQL 的地方：

```java
boolean isCalcTotalCount = engineContext.getTotalResultExecParam().isCalcTotalCount();
List<BaseDescriptor> descs = generateTotalQueryDescs(engineContext.getAllDescs(), isCalcTotalCount);
...
DataResult dt = sd.query(KryoUtil.copy(engineContext));   // 走 total 子流程
Table table = dt.getTableData();
if (isCalcTotalCount) {
    int totalCount = calcTotalCount(table, cacheKey);
    if (dr != null) dr.setTotalCount(totalCount);          // ← 直接写主 DataResult
}
return dt.getTableData();
```

`total` 子流程里只有 `TotalQueryProcessor`（`@QryProcessor(total)`），一句 `dataAction.queryTotalData4Table()` 把 SQL 发出去，结果写 `DataResult.tableData`。

### 1.4 互斥的真实生效点（这里和直觉不一样）

`AbstractFlowExecutor#prepareEngineContext` 的实际顺序是：

```java
// 第一段：建 countContext —— 此时 calcTotalCount 还是默认值 false
if (pager != null && pager.isWithTotalCount() && !totalResultExecParam.isCalcTotalCount()) {
    countContext = KryoUtil.copy(engineContext);
    countContext.setProcessorType(ProcessorType.count);
}
...
// 第二段：有合计描述器时，才计算 calcTotalCount 并复制 totalContext
if (totalDescriptor != null && !isOnlyCount(engineContext)) {
    totalResultExecParam.setCalcTotalCount(TotalResultExecUtils.isCalcTotalCount(engineContext));  // ← 这里才赋值
    cloneContext = KryoUtil.copy(engineContext);
    cloneContext.setProcessorType(ProcessorType.total);
}
```

`setCalcTotalCount` 在**新引擎链路**里全仓只有这一处调用（`old-engine/DataFlowExecutor` 另有一处兼容实现），也就是说**第一段判定时值必然是 false，countContext 照建**。互斥不靠「不建上下文」，真正拦住 `COUNT(1)` 的是 `PageCountQueryMainProcessor` 开头那一行 guard：

```java
|| context.isNeedMemoryPage() || context.getTotalResultExecParam().isCalcTotalCount()   // 主上下文此时已是 true
```

`PageCountQueryProcessor`（`{count}` 子流程）开头也有一模一样的判断，但在当前链路上它**不会命中**：`pageCountContext` 是在 `setCalcTotalCount` 之前复制的，里面的 `calcTotalCount` 恒为 `false`。所以它只是防御性写法，别把它当成互斥生效的地方。

这个复制顺序反而被兜底逻辑依赖上了：`TotalQueryMainProcessor#fallbackQueryTotalCount` 正是拿 `getPageCountContext()` 再跑一次 count 子流程——如果 countContext 也带着 `calcTotalCount=true`，它自己的 guard 会立刻 return，兜底就失效。这类「靠复制顺序成立」的逻辑很脆，改动 `prepareEngineContext` 里两段 `if` 的先后时最该警惕。

---

## 2. 为什么合计查询能算出行数

### 2.1 SQL 形态：明细小计的合计 SQL 退化成「一次全量聚合」

`TotalResultUtils#generateTotalQueryDescs(descs, isCalcCount)` 在拼合计查询前对描述器做了裁剪：

```java
newDescs = newDescs.stream()
    .filter(desc -> !(desc instanceof PagerDescriptor))              // ① 去掉分页
    .filter(desc -> filterGroup(desc, hasCharacter, totalInfos.get(0).isDetail()))  // ② 明细小计恒删 GroupDescriptor
    .filter(desc -> { ... })                                          // ③ 只留小计字段与分组字段
    ...
// ④ 有 groupCodes 才保留排序，否则全删
if (groupCodes 非空) 只留按 groupCodes 的排序; else 删掉全部 SortDescriptor;

if (isCalcCount) {
    SelectDescriptor countDesc = new SelectDescriptor("ia_total_count_code");
    countDesc.setSourceExp("count(1)");
    countDesc.setSourceType(FieldSourceType.New);
    countDesc.getFieldInfo().setSubType(FieldSubType.database);
    newDescs.add(countDesc);                                           // ⑤ 再塞一列 count(1)
}
```

于是明细小计的合计 SQL 变成：

```sql
SELECT SUM(amount) AS amount,
       MAX(bill_date) AS bill_date,
       count(1) AS ia_total_count_code     -- 引擎注入
FROM   t_order
WHERE  <和主查询完全相同的过滤条件：租户、数据权限、参数、多语…>
-- 没有 GROUP BY（明细小计会把 GroupDescriptor 整条裁掉）
-- 没有 ORDER BY（groupCodes 为空时清空；非空只保留按分组列的排序）
-- 没有 LIMIT（PagerDescriptor 被过滤）
```

这条 SQL 的结果集是**一行**，其中 `count(1)` 统计的就是「过滤后参与聚合的明细行数」——这正好是分页要的总条数。`resultType` 为 null 也保证了交叉表的列维度展开不会把行数放大。

### 2.2 回填路径

```java
// TotalResultUtils#calcTotalCount：把列求和，兼容数值列与字符串列（部分方言返回 String/BigDecimal）
if (!TableUtils.containsColumn(table, "ia_total_count_code")) return 0;
Table result = isStringColumn ? table.summarize(col, BigDecimalAggregateFunctions.stringSum).apply()
                              : table.summarize(col, AggregateFunctions.sum).apply();
int totalCount = new BigDecimal(result.getString(0, 0)).intValue();
if (cacheKey != null) countCache.put(cacheKey, totalCount);   // 写总数缓存，后续翻页直接命中
```

外层 `queryTotalData` 再 `dr.setTotalCount(totalCount)`，`dr` 就是主流程的 `DataResult`。所以「合计一条 SQL 同时交付了合计值 + 总行数」，缓存也一并写好了。

### 2.3 `isCalcTotalCount` 的五道闸门（逐条对代码）

`TotalResultExecUtils#isCalcTotalCount` 返回 true 必须同时满足：

| # | 判定 | 为什么必须 |
|---|---|---|
| 1 | `!totalDescriptor.isCalTotalWithoutPage()` | 分析参数 `calTotalWithoutPage=1` 是上层显式开关：要求「分页查询不要推到小计 SQL 上」（`GroupAreaProcessor` / `CrossAreaProcessor` / `PivotAreaProcessor` 里读取），此时必须独立 count |
| 2 | `!NCCServiceUtil.isNCCEnv()` | NCC 环境的取数链路不适用这套口径（代码直判，不做解释） |
| 3 | `!isNotDetailTotal(context)` | **所有小计都是聚合小计**（`totalInfos` 里没有一个 `isDetail()`）时不行：聚合小计的合计 SQL 带 GROUP BY，`count(1)` 数的是「分组后每个组的行数」，不是明细总行数 |
| 4 | `extendParam == null`，或者「`dimensionType != FIXCODE` 且 `pivotMd == null \|\| empty(pivotMd.getColDims())`」 | 有列维度时结果会按列展开，一行明细变多行；科目树（`FIXCODE`）走 rollup 查询，汇总结果的行数和明细行数不是一个口径。注意代码里这两个条件是 `\|\|` 和 `&&` 混写，`extendParam == null` 会**跳过**维度检查，读这段别按字面直觉理解 |
| 5 | 所有 `SelectDescriptor` 都**不是聚合的**（`noneMatch(DescriptorUtils.isAggSelectDesc)`） | 主查询本身已经按维度聚合时，返回的是「组数」而不是「明细行数」，分页要的是后者 |

`isAggSelectDesc` 的定义：

```java
if (descriptor.getAggType() != AggType.NONE) return true;                       // SUM/COUNT/AVG…
if (FieldSourceType.New == fieldSrc && 非空(sourceExp))
    return AggValidateUtil.isAgg(descriptor.getSourceExp());                    // 统一公式里含聚合函数
return false;
```

一句话记法：**「明细查询 + 明细小计 + 无列维度 + 非 rollup + 非 NCC + 没关开关」才顺带算总数**。这也解释了为什么这条优化主要落在明细表类报表上——分组表/交叉表的指标都是聚合的，第 5 条就过不去。

### 2.4 一句话的「为什么」

> 合计 SQL 和 count SQL 扫的是**同一份数据**：同一个 FROM、同一组 WHERE、同一个数据源。合计 SQL 本来就要扫全量明细做聚合，而这条 SQL 没有分页、没有分组、没有排序（明细小计会把它们裁掉），所以它自己就是「全量过滤结果」——加一个 `count(1)` 等于零成本拿到行数。反过来说，只要合计 SQL 的分组/展开改变了行数语义（聚合小计、列维度 pivot、科目树 rollup），这条路就走不通，代码里那五个闸门就是在挡这些情况。

---

## 3. 注意事项（按被坑的概率排序）

### 3.1 合计值缓存命中、总数缓存失效 ⇒ 总数丢失（已修）

`getTotalResult` 命中 `TotalResultCache` 时合计 SQL 根本不执行，`count(1)` 也就没跑；如果 `countCache` 因为过期或容量驱逐失效（容量 1000、24 小时），`totalCount` 会停在 `-1`。修复方式是在 `TotalQueryMainProcessor` 里加兜底：检测到 `originTotalCount < 0` 就先读 `countCache`，还没有就**复用 count 子流程独立查一次**，由子流程自己回写缓存。

对应提交：`bbe65924db perf: 明细小计合计总条数缓存失效时兜底独立查询总条数`，测试在 `TotalQueryMainProcessorTest`（缓存命中 / 无分页 / 不需要总数 / 无 countContext / 正常兜底 / 异常吞掉 六个场景）。

### 3.2 小计流程把 `subTotalQuery` 留在共享线程上 ⇒ count 少算（真实 BUG，两次修复）

`TotalQueryMainProcessor` 会把小计标志写进 `InvocationInfoProxy` 的 ctx/param：

```java
InvocationInfoProxy.setCtx(SUB_TOTAL_FLAG, TRUE_VALUE);
InvocationInfoProxy.setParam(SUB_TOTAL_FLAG, TRUE_VALUE);
```

这是**线程级上下文**，而引擎的查询处理器是丢线程池异步跑的。不清理的后果是同一请求里并行的 count / main 流程读到 `subTotalQuery=1`，SQL 模型按小计口径渲染，`<#if param('subTotalQuery') != '1'>` 包住的明细 UNION 分支被裁掉——总条数少算固定的一段行数（日志里的典型表现是 1063 变 953，差的就是那条分支）。

修复分两步，两步都要有：

1. `d3167f7d20`：`TotalQueryMainProcessor` 在 `try/finally` 里从 ctxs 和 params 移除 `SUB_TOTAL_FLAG`；
2. `e46291c1a7`：模板 `param('subTotalQuery')` 的兜底取值来自 `ParamHolder`（ThreadLocal），它在 `fetchTotalResultBySingleQuery` 出口才清，于是整段加了 `try/finally { ParamHolder.clear(); }`。

面试可讲的价值点：**引擎里「线程级上下文」比对象状态危险得多**，`InvocationInfoProxy`、`ParamHolder`、`ThreadLocalHolder` 都是同一类风险；异步派发还会把父线程上下文复制给子线程，写进去的东西不清就跟着线程池活下去。

### 3.3 失败是静默的，别用「有数据」推断「总数对」

- `PageCountQueryMainProcessor` 把 `sd.query(countContext)` 包在 `catch (Throwable)` 里，只记日志；`rowsCount == -1` 直接返回 → 主结果成功、没有总数；
- `PageCountQueryProcessor#getRowsCount` 失败会抛异常并被上一层吞掉；
- `getTotalResult` / `queryTotalData` 失败返回 `null`，合计和总数一起没有；
- `calcTotalCount` 列不存在返回 **0**，`NumberFormatException` 返回 **-1**。

`DataResult` 的取值语义也要分清：

| 方法 | 行为 |
|---|---|
| `getOriginTotalCount()` | 返回真实字段值，`-1` = 没算出来，`0` = 也没算出来但不会触发兜底（`< 0` 判断） |
| `getTotalCount()` | `-1` 或 `0` 时回落到 `memoryTable.recordCount` 或当前行数——**看起来永远有值**，所以用错方法会把「查不到总数」误判成「总数等于本页行数」 |

### 3.4 多路拆分小计会各写一次 `totalCount`

`needMultiQuery` 为 true（`splitGroup=true`、聚合小计、去重计数/计数/平均值、小计列含分析公式）时，`sliceContext` 会拆成多个上下文并行查，**每个子上下文都继承了 `calcTotalCount=true`**，于是每个 `queryTotalData` 都执行一次 `dr.setTotalCount(...)` 和 `countCache.put(...)`——最后一个写入的赢。

当前对明细小计基本无害：合计 SQL 不带 GROUP BY，每路 `count(1)` 算的都是同一个全量行数。但这是个**隐式不变量**——如果以后明细小计的合计 SQL 改成带分组/带 HAVING 差异化的形态，这里会静默变成「某一路的行数」。改 `generateTotalQueryDescs` 或 `sliceContext` 时应当覆盖多路 + `calcTotalCount` 的组合。

### 3.5 主流程与 count 是并发的，`totalCount` 的写入有同步保护

`MainQueryProcessor` 查完主数据后 `finalDataResult.copyTableData(query4Table)`，里面是：

```java
synchronized (this) {
    if (this.totalCount == -1 && dr.totalCount > -1) this.totalCount = dr.totalCount;
}
```

注释写的是「避免异步设置总条数被此处代码覆盖」。所以**不要在 `copyTableData` 里改成无条件赋值**，否则会丢总数。

### 3.6 缓存 key 是临时表名，互斥的两条路共享它

`countCache` 与 `TotalResultCache` 的 key 都是 `QueryExtendParam.tempTableName`。含义是：同一个临时表（同一份取数结果）的翻页共享总数与合计值。所以排查「总数不对」时要先确认临时表是否被复用/重建——key 撞了会拿到上一次的数。

### 3.7 摘排序分三层，行为并不完全一样

- count 主流程：显式 `setSortDescriptor(null)` 并移除所有 `SortDescriptor`；参数 `sortCalInCount=true` 时先把原排序拷到 `pageSortDescriptor`，**ORDER BY 照样摘**，但 `DynamicRefArchivesProcessor` 会读 `pageSortDescriptor` 里的字段 code，保证排序引用的关联档案/计算字段在 count SQL 里仍被推导出来；
- count SQL 生成层：`removeOrder` 递归摘排序，但 `limit != null` 的层保留；
- total 层：明细小计的 `generateTotalQueryDescs` 在 `groupCodes` 为空时清空排序。

走兜底路径（3.1）时，直接复用 `pageCountContext` 进 count 子流程，`PageCountQueryMainProcessor` 的摘排序不会执行，只剩 `getSelectSql4Count` 里的 `removeOrder` 兜底——结果正确，但 `sortCalInCount`/`pageSortDescriptor` 那条保护也就不生效了。改 `removeOrder` 的条件时要想到这条路径。

### 3.8 想验证这条优化是否生效

1. 看事件：「总条数数据查询流程」（`PageCountQueryMainProcessor`，UID `..._21EBFAD605200044`）与「总条数数据查询流程」（`PageCountQueryProcessor`，`..._21EBFAD605200051`）都不出现、而「小计合计查询流程」（`..._21EBFAD605200052`）出现，说明这一页走了互斥。（注意 `PageCountQueryProcessor` 的事件建在 guard **之前**，所以它的出现只证明 count 子流程被调起，不证明 `COUNT(1)` 真的发了。）
2. 抓 SQL：明细小计的合计 SQL 里应有 `ia_total_count_code` 或 `count(1)` 出现在 SELECT 里；
3. 翻第二页看是否命中 `countCache`（日志「读取数据总量缓存」）；
4. 一致性：同条件把页大小调成 1 与 1000，`getOriginTotalCount()` 应一致；再和 `SELECT COUNT(*)` 手工对比一次。

---

## 4. 面试怎么讲

### 30 秒版

> 「分页要总数，常规做法是再发一条 `COUNT(1)`，把主查询的 FROM/WHERE 再扫一遍。引擎里有个互斥优化：如果这次查询是明细查询 + 明细小计，小计那条 SQL 本来就要全量扫一遍做聚合，而且明细小计的合计 SQL 会把分页、分组、排序全部裁掉——它自己就是全量过滤结果。引擎就顺手在投影里加一列 `count(1)`，结果回来按列求和，直接写进 `totalCount` 和缓存，count 子流程就不用跑了。
>
> 判定函数是 `TotalResultExecUtils#isCalcTotalCount`，五个闸门：分析参数没关、不是 NCC、不是纯聚合小计、没有交叉表列维度也不是科目树 rollup、主查询里没有聚合字段。任何一条不满足就回退成独立 `COUNT(1)`。
>
> 真正拦住 SQL 的不是「不建 count 上下文」——上下文其实照建，因为 `isCalcTotalCount` 在复制之后才赋值；拦住的是 `PageCountQueryMainProcessor` 开头那一行 guard。」

### 追问收敛

| 追问 | 答法 |
|---|---|
| 为什么聚合小计不行？ | 它的合计 SQL 带 GROUP BY，`count(1)` 数的是组内行数，不是明细总行数；交叉表列维度、科目树 rollup 同理，行数语义都被改变了 |
| 那条 `count(1)` 到底长什么样？ | 明细小计的合计 SQL：`SELECT SUM(指标), … , count(1) AS ia_total_count_code FROM … WHERE <同主查询条件>`，没有 GROUP BY / ORDER BY / LIMIT；回来对 `ia_total_count_code` 列求和写 `totalCount`，同时写 `countCache` |
| 那缓存怎么办？ | `countCache`（1000 容量、24 小时、key=临时表名）在合计顺带算数时就一起写好了；合计值缓存命中而总数缓存失效时有兜底：检测 `originTotalCount < 0`，先读缓存，再复用 count 子流程补查一次 |
| 有没有被这条优化坑过？ | 有：小计流程把 `subTotalQuery` 写进 `InvocationInfoProxy` 和 `ParamHolder` 两个线程级上下文没清理，异步派发后被并行的 count 流程读到，SQL 模型按小计口径渲染、裁掉了明细 UNION 分支，总条数稳定少一段。修法是两个出口都 `try/finally` 清理 |
| 失败了会怎样？ | 静默：count 异常被 `catch (Throwable)` 吞掉，`rowsCount=-1` 直接返回；`getTotalCount()` 会回落到当前页行数，所以看起来「有值」，实际总数丢了。判断要用 `getOriginTotalCount()` |
| 怎么证明优化生效？ | 没有「总条数数据查询流程」事件、合计 SQL 里出现 `count(1)`/`ia_total_count_code`、第二页命中缓存、把页大小改成 1 和 1000 总数一致 |

---

## 5. 时序对照：到底省了什么

```mermaid
sequenceDiagram
  participant M as 主流程(main)
  participant C as count 子流程
  participant T as total 子流程
  participant DB as 数据库

  Note over M,DB: 互斥生效（明细查询 + 明细小计）
  par 并行
    M->>DB: 主分页 SQL（LIMIT/OFFSET）
    T->>DB: 合计 SQL（含 count(1)，无 GROUP BY/ORDER BY/LIMIT）
  end
  DB-->>T: 一行合计 + ia_total_count_code
  T-->>M: totalCount 与 totalData 一起回写

  Note over M,DB: 不互斥（聚合小计 / 有列维度 / NCC 等）
  par 并行
    M->>DB: 主分页 SQL
    C->>DB: COUNT(1) 包住主查询块
    T->>DB: 合计 SQL（带 GROUP BY）
  end
```

差别就在中间那条 `COUNT(1)`：它和主查询共享同样的 FROM/WHERE，各库都要再扫一遍，遇到宽表、多 JOIN、数据权限生成的大段条件时往往比主查询本身还慢。

---

## 6. 代码出处

| 类 / 方法 | 位置 | 作用 |
|---|---|---|
| `AbstractFlowExecutor#prepareEngineContext` | `calc-engine/.../flow/core/AbstractFlowExecutor.java` | 建 `pageCountContext` / `totalContext`；`setCalcTotalCount` 在 count 上下文复制之后 |
| `TotalResultExecUtils#isCalcTotalCount` | `calc-engine/.../flow/util/TotalResultExecUtils.java` | 五道闸门，判定能否顺带算总数 |
| `TotalResultExecUtils#isNotDetailTotal` | 同上 | 纯聚合小计 → 不可顺带算 |
| `TotalResultExecUtils#queryTotalData` | 同上 | 生成合计描述器、执行、`calcTotalCount` 回写 `totalCount` |
| `TotalResultExecUtils#getTotalResult` / `fetchTotalResult` | 同上 | 合计值缓存、单查/多查分支 |
| `TotalResultUtils#generateTotalQueryDescs` | `calc-engine/.../tablesaw/calc/TotalResultUtils.java` | 裁剪分页/分组/排序，注入 `count(1)` 描述器 |
| `TotalResultUtils#calcTotalCount` | 同上 | 对 `ia_total_count_code` 列求和并写 `countCache` |
| `TotalResultUtils` 常量 | 同上 | `TOTAL_COUNT_CODE = "ia_total_count_code"`、`countCache`、`TO_CHANGE_AGG_SET` |
| `TotalQueryMainProcessor` | `calc-engine/.../flow/core/processor/query/TotalQueryMainProcessor.java` | 合计入口、兜底查总数、`SUB_TOTAL_FLAG` 写入与清理 |
| `TotalQueryProcessor` | 同目录 | `{total}` 子流程查询器，`queryTotalData4Table()` |
| `PageCountQueryMainProcessor` | 同目录 | `{main, empty}` 里发起 count，摘排序，读缓存 |
| `PageCountQueryProcessor` | 同目录 | `{count}` 子流程，`getRowsCount()`、写缓存 |
| `CommonSqlCreator#getSelectSql4Count` / `removeOrder` | `query-engine/.../factory/impl/CommonSqlCreator.java` | `COUNT(1)` 包查询块、递归摘排序 |
| `DescriptorUtils#isAggSelectDesc` | `calc-engine/.../flow/util/DescriptorUtils.java` | 判断描述器是否为聚合（含统一公式里的聚合函数） |
| `TotalResultExecParam` | `engine-common/.../engine/common/TotalResultExecParam.java` | `calcTotalCount` 字段与 Kryo 复制 |
| `DataResult` | `engine-common/.../engine/model/DataResult.java` | `getTotalCount` 回落语义、`getOriginTotalCount`、`copyTableData` 同步保护 |
| `GroupAreaProcessor` 等 | `iuap-data-analytic/.../analysis/exe/processor/area/` | 上层读取分析参数 `calTotalWithoutPage` 写入 `TotalDescriptor` |

相关提交：`bbe65924db`（兜底查总数）、`d3167f7d20`、`e46291c1a7`（`subTotalQuery` 线程上下文清理）、`398356517f`（小计参数收敛到 `TotalResultExecParam`）。