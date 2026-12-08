# 构建并发布到 CloudBase 静态网站托管
#
# 前置：
#   1. npm i -g @cloudbase/cli         （已装）
#   2. tcb login                        （微信扫码或 API Key，需要本人操作一次）
#   3. 环境 ID（tcb env list 查看），或用环境变量 CLOUDBASE_ENV_ID 指定
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File docs/yondata-kb/tools/deploy_cloudbase.ps1 -EnvId <环境ID>
#   $env:CLOUDBASE_ENV_ID = "<环境ID>"; .\docs\yondata-kb\tools\deploy_cloudbase.ps1
#
# 说明：站点发布在环境的 /kb-site/ 子路径下，访问 https://<默认域名>/kb-site/。
# dist/gh-pages 自带 .git，上传前会复制到 .runtime/cloudbase-deploy 并排除 .git。
# CLI 的 --verify 在 Windows 上会误报“missing”，因此脚本不做上传后校验，改为发布后列出远端文件。

param(
  [string]$EnvId = $env:CLOUDBASE_ENV_ID,
  [string]$CloudPath = "/kb-site/"
)

$ErrorActionPreference = "Stop"
$Tools = $PSScriptRoot
$Kb = Split-Path $Tools -Parent
$Root = Split-Path (Split-Path $Kb -Parent) -Parent
$Stage = Join-Path $Root ".runtime\cloudbase-deploy"
$Source = Join-Path $Kb "dist\gh-pages"

$tcb = Get-Command tcb -ErrorAction SilentlyContinue
if (-not $tcb) {
  Write-Error "未找到 tcb，请先运行：npm i -g @cloudbase/cli"
}

if (-not $EnvId) {
  Write-Host "未提供环境 ID。先登录并查看环境："
  Write-Host "  tcb login"
  Write-Host "  tcb env list"
  Write-Host "然后重跑：-EnvId <环境ID>，或设置 CLOUDBASE_ENV_ID"
  exit 2
}

Write-Host "==> 构建 content.js"
Push-Location $Root
try {
  python "$Kb\tools\build_kb.py"
  if ($LASTEXITCODE -ne 0) { throw "build_kb.py 失败" }

  Write-Host "==> 打包 dist/gh-pages"
  python "$Kb\tools\build_site_dist.py"
  if ($LASTEXITCODE -ne 0) { throw "build_site_dist.py 失败" }

  if (Test-Path (Join-Path $Root ".runtime\cloudbase-apikey.json")) {
    Write-Host "==> 部署后端 kb-api（含 content.json 与数据库）"
    python "$Kb\tools\deploy_cloudbase_api.py" --env-id $EnvId
    if ($LASTEXITCODE -ne 0) { throw "deploy_cloudbase_api.py 失败" }
  } else {
    Write-Host "==> 未找到 .runtime\cloudbase-apikey.json，跳过后端部署"
  }

  Write-Host "==> 准备上传目录（排除 .git）"
  $StageRoot = [System.IO.Path]::GetFullPath((Join-Path $Root ".runtime"))
  $StagePath = [System.IO.Path]::GetFullPath($Stage)
  if (-not $StagePath.StartsWith($StageRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "上传暂存目录不在 .runtime 下：$StagePath"
  }
  if (Test-Path -LiteralPath $Stage) {
    Remove-Item -LiteralPath $Stage -Recurse -Force
  }
  New-Item -ItemType Directory -Path $Stage | Out-Null
  Get-ChildItem -LiteralPath $Source -Force |
    Where-Object { $_.Name -ne ".git" } |
    ForEach-Object {
      Copy-Item -LiteralPath $_.FullName -Destination $Stage -Recurse -Force
    }

  Write-Host "==> 发布到 CloudBase 环境 $EnvId 的 $CloudPath"
  & $tcb.Source hosting deploy $Stage $CloudPath -e $EnvId
  if ($LASTEXITCODE -ne 0) { throw "tcb hosting deploy 失败" }

  Write-Host "==> 远端文件："
  & $tcb.Source hosting list $CloudPath -e $EnvId
  Write-Host "==> 完成：https://<环境默认域名>$CloudPath（控制台「静态网站托管」可查域名）"
} finally {
  Pop-Location
}
