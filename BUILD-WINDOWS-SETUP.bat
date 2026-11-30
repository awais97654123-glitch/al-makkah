@echo off
title Al-Makkah Battery POS - Windows .exe Setup Builder
color 0B
echo ================================================================
echo   Al-Makkah Battery ^& Solar System POS - Windows Setup Builder
echo ================================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js is not installed on this PC.
  echo Please install Node.js LTS from https://nodejs.org/ and try again.
  pause
  exit /b 1
)

echo Building Al-Makkah-Battery-POS-Setup-1.0.0.exe...
echo.
call npm run setup:win
if %errorlevel% neq 0 (
  echo.
  echo [ERROR] Build failed. Check your internet connection or Node.js installation.
  pause
  exit /b 1
)

echo.
echo ================================================================
echo   SUCCESS! Installer ready in "release\"
echo   File: release\Al-Makkah-Battery-POS-Setup-1.0.0.exe
echo ================================================================
explorer release
pause
