@echo off
cd /d "%~dp0"
if not exist "runtime\pythonw.exe" (
  echo Runtime folder is missing. Please extract the whole ZIP package again.
  pause
  exit /b 1
)
start "" "runtime\pythonw.exe" "app\server.py"
exit /b 0
