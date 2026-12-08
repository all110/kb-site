# 算法思想：BFS 与 DFS

> BFS 求「最少步数」，DFS 求「能不能到 / 所有方案」。网格题和树题是它们的主场，模板几乎不变。

---

## 一、适用场景

| 问题 | 选择 |
|---|---|
| 无权图最短路径、最少操作次数 | BFS |
| 多源扩散（腐烂、火灾、传染） | 多源 BFS |
| 连通块、岛屿、区域填充 | DFS / BFS |
| 所有路径、排列组合 | 回溯 DFS |
| 拓扑序（配合入度） | BFS |
| 环检测（有向图） | DFS 三色标记 |

## 二、核心模板

### 2.1 网格 BFS（最短步数）

```java
int[][] DIRS = {{1,0},{-1,0},{0,1},{0,-1}};

int bfs(int[][] grid, int sr, int sc, int tr, int tc) {
    int m = grid.length, n = grid[0].length;
    boolean[][] vis = new boolean[m][n];
    Queue<int[]> q = new LinkedList<>();
    q.offer(new int[]{sr, sc});
    vis[sr][sc] = true;
    int steps = 0;
    while (!q.isEmpty()) {
        int size = q.size();
        for (int i = 0; i < size; i++) {
            int[] cur = q.poll();
            if (cur[0] == tr && cur[1] == tc) return steps;
            for (int[] d : DIRS) {
                int nr = cur[0] + d[0], nc = cur[1] + d[1];
                if (nr < 0 || nr >= m || nc < 0 || nc >= n) continue;
                if (vis[nr][nc] || grid[nr][nc] == 1) continue;
                vis[nr][nc] = true;          // 入队即标记
                q.offer(new int[]{nr, nc});
            }
        }
        steps++;
    }
    return -1;
}
```

### 2.2 多源 BFS（腐烂的橘子）

```java
int orangesRotting(int[][] grid) {
    int m = grid.length, n = grid[0].length;
    Queue<int[]> q = new LinkedList<>();
    int fresh = 0;
    for (int i = 0; i < m; i++)
        for (int j = 0; j < n; j++) {
            if (grid[i][j] == 2) q.offer(new int[]{i, j});
            else if (grid[i][j] == 1) fresh++;
        }
    int minutes = 0;
    while (!q.isEmpty() && fresh > 0) {
        int size = q.size();
        for (int k = 0; k < size; k++) {
            int[] cur = q.poll();
            for (int[] d : DIRS) {
                int nr = cur[0] + d[0], nc = cur[1] + d[1];
                if (nr < 0 || nr >= m || nc < 0 || nc >= n || grid[nr][nc] != 1) continue;
                grid[nr][nc] = 2;
                fresh--;
                q.offer(new int[]{nr, nc});
            }
        }
        minutes++;
    }
    return fresh == 0 ? minutes : -1;
}
```

### 2.3 DFS 连通块（岛屿数量）

```java
int numIslands(char[][] grid) {
    int count = 0;
    for (int i = 0; i < grid.length; i++)
        for (int j = 0; j < grid[0].length; j++)
            if (grid[i][j] == '1') { count++; dfs(grid, i, j); }
    return count;
}

void dfs(char[][] g, int i, int j) {
    if (i < 0 || i >= g.length || j < 0 || j >= g[0].length || g[i][j] != '1') return;
    g[i][j] = '0';                       // 标记访问
    dfs(g, i + 1, j); dfs(g, i - 1, j); dfs(g, i, j + 1); dfs(g, i, j - 1);
}
```

### 2.4 树的 DFS（递归）

```java
int maxDepth(TreeNode root) {
    if (root == null) return 0;
    return 1 + Math.max(maxDepth(root.left), maxDepth(root.right));
}
```

### 2.5 有向图环检测（三色标记）

```java
int[] color;   // 0 未访问，1 访问中，2 已完成

boolean hasCycle(List<Integer>[] g) {
    color = new int[g.length];
    for (int i = 0; i < g.length; i++)
        if (color[i] == 0 && dfs(g, i)) return true;
    return false;
}

boolean dfs(List<Integer>[] g, int u) {
    color[u] = 1;                        // 访问中
    for (int v : g[u]) {
        if (color[v] == 1) return true;  // 回到访问中的节点 → 有环
        if (color[v] == 0 && dfs(g, v)) return true;
    }
    color[u] = 2;                        // 完成
    return false;
}
```

## 三、复杂度

| 模型 | 时间 | 空间 |
|---|---|---|
| 网格 BFS/DFS | O(m·n) | O(m·n) |
| 图 BFS/DFS | O(V + E) | O(V) |
| 多源 BFS | O(m·n) | O(m·n) |

## 四、BFS 与 DFS 怎么选

| 维度 | BFS | DFS |
|---|---|---|
| 最短路（无权） | ✅ 天然正确 | ❌ 需要枚举所有路径 |
| 内存 | 最坏 O(宽度) | 最坏 O(深度) |
| 所有方案 | 不擅长 | ✅ 回溯 |
| 环检测 | 拓扑排序 | 三色标记 |
| 递归栈溢出 | 无 | 深图要注意 |

## 五、例题清单

- 200. 岛屿数量
- 695. 岛屿的最大面积
- 994. 腐烂的橘子
- 542. 01 矩阵（多源 BFS）
- 1091. 二进制矩阵中的最短路径
- 127. 单词接龙（BFS）
- 207. 课程表（环检测）
- 130. 被围绕的区域（DFS 边界扩散）
- 733. 图像渲染
- 104. 二叉树的最大深度

## 六、易错点

- BFS 一定「入队时标记」，否则同一节点可能重复入队；
- 网格方向数组写成 `{{1,0},{-1,0},{0,1},{0,-1}}`，别漏方向；
- 多源 BFS 要把所有源点先入队，再统一扩散；
- DFS 递归深度可能超过栈限制，深图改用显式栈；
- 回溯型 DFS 记得撤销状态，连通块型 DFS 不需要撤销。

## 七、延伸专题

### 7.1 双向 BFS

从起点和终点同时按层扩展，任一侧碰到对方访问过的节点就结束。状态空间按分支因子 `b`、深度 `d` 增长时，单向是 `O(b^d)`，双向是 `O(b^(d/2))`。

```java
int biBfs(String start, String target) {
    Set<String> begin = new HashSet<>(List.of(start));
    Set<String> end = new HashSet<>(List.of(target));
    Set<String> visited = new HashSet<>(begin);
    int steps = 0;
    while (!begin.isEmpty() && !end.isEmpty()) {
        if (begin.size() > end.size()) {           // 每次扩展较小的一侧
            Set<String> t = begin; begin = end; end = t;
        }
        Set<String> next = new HashSet<>();
        for (String cur : begin) {
            for (String nb : neighbors(cur)) {
                if (end.contains(nb)) return steps + 1;
                if (visited.add(nb)) next.add(nb);
            }
        }
        begin = next;
        steps++;
    }
    return -1;
}
```

- 适用：起点终点都明确、状态可逆（如单词接龙、八数码、开锁）；
- 易错：两层扩展的步数要分别计数，相遇时的总步数是两边之和；
- 例题：127 单词接龙、752 打开转盘锁、773 滑动谜题。

### 7.2 0-1 BFS（双端队列）

边权只有 0 和 1 时，用双端队列代替优先队列：权 0 的边入队首，权 1 的边入队尾，每个点仍只出队一次，O(V + E)。

```java
int[] dist = new int[n];
Arrays.fill(dist, Integer.MAX_VALUE);
Deque<Integer> dq = new ArrayDeque<>();
dist[s] = 0;
dq.addFirst(s);
while (!dq.isEmpty()) {
    int u = dq.pollFirst();
    for (int[] e : g[u]) {                 // e = {v, w}, w ∈ {0,1}
        if (dist[u] + e[1] < dist[e[0]]) {
            dist[e[0]] = dist[u] + e[1];
            if (e[1] == 0) dq.addFirst(e[0]);
            else dq.addLast(e[0]);
        }
    }
}
```

- 本质是「边权很小的 Dijkstra」，不用堆，常数更小；
- 例题：1368 使网格图至少有一条有效路径的最小代价、2290 移除障碍物的最小数目；
- 易错：点可能多次入队，出队时无需再判 visited（距离更小时才入队）。

### 7.3 A* 与启发式搜索

A* 在 Dijkstra 上加入启发函数 `h(n)`（到终点的估计代价），按 `f = g + h` 出队。`h` 可采纳（不高估）才能保证最优；`h` 一致时每个点只扩展一次。详见 [图与并查集 · 7.4](数据结构-图与并查集.md)。

- `h ≡ 0` 退化为 Dijkstra；`h` 越准，搜索越聚焦；
- 常见启发：网格曼哈顿距离、八数码的曼哈顿距离和；
- 例题：773 滑动谜题、LintCode 骑士最短路径。

### 7.4 DFS 序与欧拉序

**DFS 序（时间戳）**：记录进入 `tin[u]` 与离开 `tout[u]`，子树在 DFS 序上是连续区间 `[tin[u], tout[u]]`。

- 判断祖先：`u` 是 `v` 的祖先 ⇔ `tin[u] ≤ tin[v] && tout[v] ≤ tout[u]`；
- 子树查询 / 子树加 → 转成序列上的区间问题（树状数组 / 线段树）；
- 树上路径转区间：配合树链剖分。

**欧拉序**：DFS 经过节点就记录一次（进入和回溯都记），长度 2n-1；`u` 第一次出现到 `v` 第一次出现之间深度最小的点就是 LCA，配合 ST 表可 O(1) 查询。

```java
void dfs(int u, int fa) {
    tin[u] = ++timer;
    order[timer] = u;
    for (int v : g[u]) if (v != fa) { depth[v] = depth[u] + 1; dfs(v, u); }
    tout[u] = timer;      // 子树区间右端
}
```

- 例题：236 二叉树最近公共祖先、1483 树节点的第 K 个祖先、子树求和类问题。
