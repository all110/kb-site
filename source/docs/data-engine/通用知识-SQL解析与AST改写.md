# 通用知识：SQL 解析与 AST 改写

> 这一篇是**通用知识**，不是项目专属。项目落点放在每节末尾，用来串起「我为什么会懂这个」。

---

## 1. 为什么不能对 SQL 做字符串替换

假设想把 `SELECT * FROM t` 改成 `SELECT a,b FROM t`，用正则替换会踩到：

| 场景 | 结果 |
|---|---|
| 注释里有 `select *` | 被误改 |
| 子查询里有 `select *` | 外层规则误伤了内层 |
| 字符串常量里有 `select *` | 内容被破坏 |
| 关键字大小写混用 | 正则漏匹配 |
| 列别名与表名同名 | 替换到错误位置 |

字符串是「文本」，SQL 的语义是「树」——**只有解析成 AST，才知道改的是哪个节点、在哪个作用域**。

---

## 2. AST 与 Visitor 模式

### 2.1 SQL 的语法树大致长什么样

```text
SQLSelectStatement
├── SQLSelect
│   ├── SQLSelectQueryBlock
│   │   ├── selectList: [SQLSelectItem]
│   │   ├── from: SQLExprTableSource / SQLJoinTableSource / SQLSubqueryTableSource
│   │   ├── where: SQLBinaryOpExpr
│   │   ├── groupBy: SQLSelectGroupByClause
│   │   └── orderBy: SQLOrderBy
│   └── ...
└── ...
```

不同库的 AST 类名不同，但结构大同小异：**查询块（QueryBlock）是核心单位**，嵌套子查询就是 QueryBlock 里再套 QueryBlock。

### 2.2 Visitor 模式为什么适合改写

```java
// 典型形态（简化）
public class MyTrimVisitor extends SQLASTVisitorAdapter {
    @Override
    public boolean visit(SQLSelectItem x) {
        // 只关心 select item 节点
        return true;   // 继续遍历子节点
    }
    @Override
    public boolean visit(SQLExprTableSource x) {
        // 只关心表源节点
        return false;  // 不继续往下
    }
}
```

好处：

- **按节点类型分发**：不想处理的节点自动跳过；
- **作用域清晰**：Visitor 进入子查询时是自顶向下遍历，可以在进入时压栈、退出时弹栈来维护上下文；
- **可组合**：多个 Visitor 顺序执行，每个只做一件事。

---

## 3. 等价改写的安全边界

### 3.1 哪些改写是安全的

| 改写 | 为什么安全 | 前提 |
|---|---|---|
| 裁掉 SELECT 中未被外层引用的列 | 不影响行数与行内容 | 外层确实没引用（要算血缘） |
| 裁掉 LEFT JOIN 后完全没用到其列的表 | 行数对 LEFT JOIN 不变 | 该表没有在 WHERE 中用非空条件过滤（否则可能变成 INNER JOIN 语义） |
| 谓词下推到子查询 | 过滤集合相同 | 子查询没有 `LIMIT` / 窗口函数 / 聚合影响 |
| 去重复合条件 | 幂等 | 条件完全等价（含类型转换） |
| Union 列统一 | 类型兼容 | 不改变类型语义 |

### 3.2 哪些改写是危险的

| 改写 | 风险 |
|---|---|
| 把 LEFT JOIN 改成 INNER JOIN | 行数变了（经典错误） |
| 把子查询里的 `LIMIT` 去掉后再下推 | 结果集变了 |
| 对 `NULL` 做等价替换 | 三值逻辑：`a = NULL` 恒为 unknown |
| 对带副作用的函数（如序列）做去重 | 执行次数变了 |
| 裁掉列但该列被 `ORDER BY` 引用 | 排序失效 |

**一句话**：改写要想清楚「行数、行内容、NULL 语义、执行顺序」这四件事都变没变。

---

## 4. 血缘（Lineage）：改写的基础设施

要做裁剪，必须先知道「哪个列被谁引用」：

```text
SELECT a, b FROM t1 LEFT JOIN t2 ON t1.id = t2.id WHERE t1.x > 1
                        ↑
            t2 被引用了吗？只看 SELECT 列表：没有
            但 ON 条件里引用了 t2.id —— 这不等于「要 t2 的列」
```

所以需要一个**引用关系图**：

- 每个列节点 → 表达式 → 所在查询块；
- 判断某张表是否「被使用」= 它的列是否出现在 SELECT 投影、WHERE、GROUP BY、ORDER BY、HAVING、JOIN 条件中，且该引用是否向上传递到外层。

引擎里的实现就是 `BloodRelUtils`（血缘关系工具）+ 各 Visitor（`MySQLBloodRelVisitor` 等）。

---

## 5. 执行顺序 vs 书写顺序

SQL 的书写顺序和执行顺序不同，改写必须按执行顺序思考：

```text
书写：SELECT → FROM → JOIN → WHERE → GROUP BY → HAVING → ORDER BY → LIMIT
执行：FROM → JOIN → WHERE → GROUP BY → HAVING → SELECT → ORDER BY → LIMIT
```

所以：

- `WHERE` 里不能用 SELECT 的别名（MPP 数据库有些允许，但标准不允许）；
- 谓词下推要推到 `WHERE` 能生效的位置（子查询里的 `WHERE`，或 Join 之前）；
- 投影裁剪要小心 `ORDER BY` 引用了没被 SELECT 的列。

---

## 6. 常见 SQL 解析库

| 库 | 语言 | 特点 |
|---|---|---|
| **Druid**（Alibaba） | Java | 支持多方言、AST 完整、社区广；工程里最常用 |
| JSQLParser | Java | 轻量，方言支持一般 |
| Calcite | Java | 自带优化器框架（RBO/CBO），学习成本高 |
| ANTLR 自建 | 任意 | 完全可控，但要维护语法文件 |
| sqlparse / sqlglot | Python | 数据分析场景常用 |

**选型要点**：方言覆盖（尤其是国产库 DM / Kingbase）、AST 是否可修改并回写、是否有血缘支持。

---

## 7. 项目落点

> 「我们用的是 Druid 的 AST。改写链路是 8 个 Visitor 顺序执行：去 `SELECT *` → 投影裁剪 → 分组项裁剪 → 条件去重 → 子查询裁剪 → Left Join 裁剪 → 条件下推 → Union 列统一。
> 每个方言有一套 Visitor 实现（MySQL / Oracle / PgSQL / DM / Default），因为 Druid 对不同方言解析出的节点类不完全一样。
> 血缘用 `BloodRelUtils` 算引用关系图，裁表裁列都靠它判断『有没有被外层用到』。」

代码：`engine-sql/src/main/java/com/diwork/intelliv/engine/sql/optimize/rbo/`。

---

## 8. 面试追问预演

| 问题 | 答案要点 |
|---|---|
| 为什么要 AST 不要正则 | 作用域、注释、字符串、大小写、别名冲突 |
| Visitor 和递归遍历有什么区别 | Visitor 按类型分发、可组合、状态用栈维护 |
| 怎么判断一张表可以裁 | 它的列没被任何外层的有效子句引用（血缘） |
| LEFT JOIN 什么时候能裁 | 没引用其列，且没有 WHERE 对它的列做非空过滤 |
| 改写失败了怎么办 | 整条回退到原 SQL，不能半改 |
| 怎么测试改写正确 | 改写前后执行结果比对（行数 + 逐行内容），加边界用例（NULL / 空表 / 重复行） |
