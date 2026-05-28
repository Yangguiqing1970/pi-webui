@echo off
chcp 65001 >nul
title 打包 pi WebUI
cd /d "%~dp0"

setlocal enabledelayedexpansion

set "OUTPUT=%USERPROFILE%\Desktop\pi-webui.zip"
set "SRC=%~dp0"

echo.
echo   ╔══════════════════════════════════════╗
echo   ║    📦 打包 pi WebUI (绿色版)        ║
echo   ╚══════════════════════════════════════╝
echo.

:: 检查 PowerShell
where powershell >nul 2>&1
if %errorlevel% neq 0 (
    echo   ❌ 未找到 PowerShell！
    pause
    exit /b 1
)

:: 删除旧的 zip
if exist "%OUTPUT%" (
    del "%OUTPUT%"
    echo   🗑  已删除旧包: %OUTPUT%
)

echo   ⏳ 正在打包（排除 node_modules）...

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$src = '%SRC%'.TrimEnd('\');" ^
    "$dest = '%OUTPUT%';" ^
    "[System.Reflection.Assembly]::LoadWithPartialName('System.IO.Compression.FileSystem') | Out-Null;" ^
    "if (Test-Path $dest) { Remove-Item $dest -Force };" ^
    "$exclude = @('node_modules', '.git', 'package-lock.json', 'nul');" ^
    "$files = Get-ChildItem -Path $src -File | Where-Object { $exclude -notcontains $_.Name } | ForEach-Object { $_.FullName };" ^
    "$dirs = Get-ChildItem -Path $src -Directory | Where-Object { $exclude -notcontains $_.Name } | ForEach-Object { $_.FullName };" ^
    "$archive = [System.IO.Compression.ZipFile]::Open($dest, 'Create');" ^
    "foreach ($f in $files) {" ^
    "  $entryName = [System.IO.Path]::GetFileName($f);" ^
    "  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $f, $entryName) | Out-Null;" ^
    "}" ^
    "foreach ($d in $dirs) {" ^
    "  $dirName = [System.IO.Path]::GetFileName($d);" ^
    "  $subFiles = Get-ChildItem -Path $d -Recurse -File;" ^
    "  foreach ($sf in $subFiles) {" ^
    "    $relative = $sf.FullName.Substring($d.Length + 1);" ^
    "    $entryName = $dirName + '/' + $relative -replace '\\','/';" ^
    "    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $sf.FullName, $entryName) | Out-Null;" ^
    "  }" ^
    "}" ^
    "$archive.Dispose();" ^
    "Write-Host '';" ^
    "Write-Host '   ✅ 打包完成！';" ^
    "Write-Host '   📁 输出位置: ' $dest;" ^
    "$size = [math]::Round((Get-Item $dest).Length / 1KB, 1);" ^
    "Write-Host '   📏 文件大小: ' $size 'KB';" ^
    "Write-Host '';"

echo.
echo   ┌──────────────────────────────────────┐
echo   │  📋 使用说明                         │
echo   ├──────────────────────────────────────┤
echo   │                                      │
echo   │  1. 将 pi-webui.zip 复制到目标电脑   │
echo   │  2. 解压到任意目录                   │
echo   │  3. 双击 start.bat 即可使用          │
echo   │     (首次运行会自动安装 npm 依赖)    │
echo   │                                      │
echo   │  前置条件:                           │
echo   │  - Node.js (https://nodejs.org)     │
echo   │  - pi coding agent 已安装            │
echo   │                                      │
echo   └──────────────────────────────────────┘
echo.

pause
