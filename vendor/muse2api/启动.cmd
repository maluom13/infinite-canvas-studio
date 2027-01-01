@echo off
title Muse2API
cd /d "%~dp0"

if not exist "venv\Scripts\python.exe" (
    echo.
    echo [ERROR] venv not found. Run setup first.
    echo.
    pause
    exit /b 1
)

echo Starting Muse2API on http://127.0.0.1:18610 ...
echo Close this window to stop the service.
echo.

venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 18610
pause
