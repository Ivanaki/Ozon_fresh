@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\demo.ps1" -Action start -NoOpen
set "demoExit=%errorlevel%"
pause
exit /b %demoExit%
