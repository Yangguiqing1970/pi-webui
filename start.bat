@echo off
chcp 65001 >nul
title pi WebUI
cd /d "%~dp0"

echo.
echo   ╔══════════════════════════════════════╗
echo   ║       🤖 pi WebUI 启动中...         ║
echo   ╚══════════════════════════════════════╝
echo.

:: 1. 检查 Node.js 是否安装
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo   ❌ 未检测到 Node.js！请先安装 Node.js (https://nodejs.org)
    echo.
    pause
    exit /b 1
)

:: 2. 显示 Node 版本
for /f "tokens=*" %%v in ('node -v') do echo   ✅ Node.js 版本: %%v

:: 3. 检查 node_modules 是否存在，不存在则自动安装依赖
if not exist "node_modules\" (
    echo.
    echo   ⏳ 首次运行，正在安装依赖 (express, ws, multer)...
    echo.
    call npm install
    if %errorlevel% neq 0 (
        echo.
        echo   ❌ 依赖安装失败！请检查网络连接后重试。
        pause
        exit /b 1
    )
    echo.
    echo   ✅ 依赖安装完成！
) else (
    echo   ✅ 依赖已就绪
)

echo.
echo   🌐 正在启动 pi WebUI 服务器...
echo   📡 访问地址: http://localhost:3456
echo.

:: 4. 启动服务器
start "" http://localhost:3456
node server.js

pause
