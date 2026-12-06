@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。请先安装 Node.js，然后再双击本脚本。
  pause
  exit /b 1
)
echo 即将启动私密播放器本地预览服务。
echo 注意：这只适合在电脑浏览器里预览。请不要把局域网 IP 当作 iPhone 的长期安装地址。
echo.
node "tools\serve.mjs"
echo.
pause
