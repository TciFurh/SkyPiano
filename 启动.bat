@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "SkyPiano.exe" (
  start "" "SkyPiano.exe"
  goto :eof
)
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" .
  goto :eof
)
echo 找不到运行文件，请先执行 npm install
pause
