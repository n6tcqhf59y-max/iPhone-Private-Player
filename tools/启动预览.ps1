# 仅在本机预览播放器程序，不接收视频。
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "未找到 Node.js。请先安装 Node.js，然后再运行本脚本。"
  exit 1
}
Write-Host "即将启动私密播放器本地预览服务。"
Write-Host "注意：这只适合在电脑浏览器里预览。请不要把局域网 IP 当作 iPhone 的长期安装地址。"
Write-Host ""
node "tools\serve.mjs"
