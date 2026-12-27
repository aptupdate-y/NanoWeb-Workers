@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || goto neednode
where npm.cmd >nul 2>nul || goto neednode
node -e "const [m,n]=process.versions.node.split('.').map(Number);if(!(m>=24||m===22&&n>=19))process.exit(1)" || goto neednode
echo [NanoWeb] 正在安装依赖和检查环境...
call npm.cmd ci --no-audit --no-fund || goto failed
call npm.cmd test || goto failed
call npm.cmd run deploy -- %* || goto failed
if /i "%~1"=="--dry-run" goto done
if exist ".nano\bootstrap.json" start "" notepad ".nano\bootstrap.json"
if exist ".nano\check.html" start "" ".nano\check.html"
:done
pause
exit /b 0
:neednode
echo 请安装 Node.js 24 LTS，重新打开安装脚本。https://nodejs.org/
pause
exit /b 1
:failed
echo 安装未完成，请查看上面的报错。保留 .nano，在原目录重试。
pause
exit /b 1
