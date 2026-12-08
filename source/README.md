# YonData Knowledge Base - 源码

这是 `all110/kb-site` 的完整源码快照，与仓库根目录的静态站点产物并存。

## 目录

| 目录 | 内容 |
| --- | --- |
| `site/` | 前端源码（SPA、考试、编辑器、笔记、样式） |
| `tools/` | 构建、检索、发布脚本（`build_kb.py`、`build_site_dist.py`、`wiki_server.py`、`kb_groups.py`） |
| `cloudbase/` | 云函数 `kb-api`、判题服务与数据库迁移 |
| `docs/` | 知识库正文（Markdown / HTML 富文档） |
| `design-system/` | UI/UX 设计系统（由 ui-ux-pro-max 生成） |
| `skills/kb-doc-authoring/` | 知识文档生成规范 |

## 本地运行

```bash
cd site
python ../tools/wiki_server.py
# 打开 http://127.0.0.1:8766
```

## 构建静态站点

```bash
python tools/build_kb.py              # 生成 site/content.js
python tools/build_site_dist.py       # 生成 dist/gh-pages，可推 GitHub Pages
```

## 说明

- 仓库根目录是构建产物，由 `build_site_dist.py` 生成，请勿手改。
- `source/` 是源码与文档的快照；修改后重新构建根目录产物并提交。
