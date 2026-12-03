@echo off
cd /d "%~dp0"
where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm / Node.js not found. Please install Node.js first.
  pause
  exit /b 1
)
echo Starting Takukobo Desktop App...
call npm start
if errorlevel 1 (
  echo.
  echo [ERROR] Failed to start the application.
  pause
)
