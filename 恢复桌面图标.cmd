@echo off
title LingJing Canvas - Restore Desktop Icons
set "PS1=%~dp0tools\tidy-desktop.ps1"
if not exist "%PS1%" set "PS1=%~dp0tidy-desktop.ps1"
if not exist "%PS1%" (
    echo.
    echo Script not found: tidy-desktop.ps1
    echo Please put this file in the program folder, next to install.cmd
    echo.
    pause
    exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" -Restore %*
echo.
pause
