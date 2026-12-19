@echo off
cd /d "%~dp0"
if not exist "runtime\python.exe" (
  echo Runtime folder is missing. Please extract the whole ZIP package again.
  pause
  exit /b 1
)
"runtime\python.exe" "app\stop.py"
pause
