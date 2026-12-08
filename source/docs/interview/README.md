# 应聘公司笔面

各应聘公司的笔试题、面试复盘与自我介绍版本，从 `docs/yondata/` 独立出来，站点左侧标签为「应聘公司笔面」。

## 当前内容

| 公司 | 文档 |
|---|---|
| 超聚变 | [超聚变面试复盘与补充](超聚变面试复盘与补充.md)、[自我介绍-超聚变面试版](自我介绍-超聚变面试版.md) |
| 易盛信息科技 | [笔试题-易盛信息科技](笔试题-易盛信息科技.md) |

## 新增一家公司

1. 在本目录新建 Markdown，命名建议：
   - 笔试题：`笔试题-<公司名>.md`
   - 面试复盘：`面试复盘-<公司名>.md`
   - 自我介绍：`自我介绍-<公司名>.md`
2. 在 [`docs/yondata-kb/tools/kb_groups.py`](../yondata-kb/tools/kb_groups.py) 的 `interview` 项目 `sections.interview` 里加一个子分组，例如：

   ```python
   ("<公司名>", [
       "笔试题-<公司名>",
       "面试复盘-<公司名>",
   ]),
   ```

3. 重新构建：

   ```bash
   python docs/yondata-kb/tools/build_kb.py
   python docs/yondata-kb/tools/build_site_dist.py
   ```

> 站点按 `kb_groups.py` 的分组渲染左侧目录；新文档没登记会报「有文档未归入任何分组」。
