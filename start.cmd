@echo off
title c-trainer
rem ==================== c-trainer launcher ====================
rem Double-click to start the local server and open the browser.
rem KEEP THIS FILE ASCII-ONLY + CRLF: non-ASCII text in a .cmd makes
rem cmd.exe mis-parse (byte-offset drift) and the window dies instantly.
rem User-facing messages in Chinese are printed by node (server.mjs).
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js not found. Install it from https://nodejs.org/ and retry.
    echo.
    pause
    exit /b 1
)

node server.mjs --open
echo.
echo [STOPPED] c-trainer has exited. Log: state\launch.log
pause
