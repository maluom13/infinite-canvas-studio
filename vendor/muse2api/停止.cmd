@echo off
title Muse2API - Stop
echo Stopping Muse2API (port 18610) ...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":18610" ^| findstr "LISTENING"') do (
    taskkill /PID %%a /F >nul 2>&1
    echo   killed PID %%a
)
echo Done.
timeout /t 2 >nul
