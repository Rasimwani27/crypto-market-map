@echo off
rem Starts Crypto Market Map in its own minimised window and opens the page.
cd /d "%~dp0"
powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:43210/).StatusCode | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "Crypto Market Map server" /min cmd /c "set PYTHONIOENCODING=utf-8&& python server.py"
  timeout /t 3 /nobreak >nul
)
start "" http://127.0.0.1:43210/
