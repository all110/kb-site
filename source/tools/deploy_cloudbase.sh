#!/usr/bin/env bash
# 构建并发布到 CloudBase 静态网站托管（Git Bash / Linux / macOS）
#
# 前置：npm i -g @cloudbase/cli && tcb login
# 用法：CLOUDBASE_ENV_ID=<环境ID> bash docs/yondata-kb/tools/deploy_cloudbase.sh [cloudPath]
#
# 默认发布到 /kb-site/，访问 https://<默认域名>/kb-site/。
# dist/gh-pages 自带 .git，上传前复制到 .runtime/cloudbase-deploy 并排除；
# CLI 的 --verify 在 Windows 上会误报 missing，因此发布后改为列出远端文件。
set -euo pipefail

TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KB="$(dirname "$TOOLS")"
ROOT="$(cd "$KB/../.." && pwd)"
ENV_ID="${CLOUDBASE_ENV_ID:-}"
CLOUD_PATH="${1:-/kb-site/}"
STAGE="$ROOT/.runtime/cloudbase-deploy"

if ! command -v tcb >/dev/null 2>&1; then
  echo "未找到 tcb，请先运行：npm i -g @cloudbase/cli" >&2
  exit 1
fi

if [ -z "$ENV_ID" ]; then
  echo "未提供环境 ID。先登录并查看环境："
  echo "  tcb login"
  echo "  tcb env list"
  echo "然后重跑：CLOUDBASE_ENV_ID=<环境ID> bash $0"
  exit 2
fi

cd "$ROOT"
echo "==> 构建 content.js"
python "$KB/tools/build_kb.py"
echo "==> 打包 dist/gh-pages"
python "$KB/tools/build_site_dist.py"

if [ -f "$ROOT/.runtime/cloudbase-apikey.json" ]; then
  echo "==> 部署后端 kb-api（含 content.json 与数据库）"
  python "$KB/tools/deploy_cloudbase_api.py" --env-id "$ENV_ID"
else
  echo "==> 未找到 .runtime/cloudbase-apikey.json，跳过后端部署"
fi

echo "==> 准备上传目录（排除 .git）"
rm -rf "$STAGE"
mkdir -p "$STAGE"
(cd "$KB/dist/gh-pages" && tar --exclude=.git -cf - .) | (cd "$STAGE" && tar -xf -)

echo "==> 发布到 CloudBase 环境 $ENV_ID 的 $CLOUD_PATH"
MSYS_NO_PATHCONV=1 tcb hosting deploy ".runtime/cloudbase-deploy" "$CLOUD_PATH" -e "$ENV_ID"

echo "==> 远端文件："
MSYS_NO_PATHCONV=1 tcb hosting list "$CLOUD_PATH" -e "$ENV_ID"
echo "==> 完成：https://<环境默认域名>$CLOUD_PATH（控制台「静态网站托管」可查域名）"
