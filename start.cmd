@echo off
rem ==================== c-trainer 启动器 ====================
rem 双击本文件：启动本地服务并自动打开浏览器
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未找到 Node.js，请先安装：https://nodejs.org/
    pause
    exit /b 1
)

node server.mjs --open
pause
