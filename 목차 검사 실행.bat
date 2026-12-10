@echo off
setlocal
cd /d "%~dp0"
if exist "dashboard\runtime\node.exe" (
  "dashboard\runtime\node.exe" "toc-check\server.mjs"
) else (
  node "toc-check\server.mjs"
)
if errorlevel 1 pause
