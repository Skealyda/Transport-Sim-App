@echo off
setlocal
title Transport Simulator
cd /d "%~dp0"

set "PORT=4173"
set "URL=http://localhost:%PORT%/"
set "STAMP=node_modules\.run-bat-lock"

where node >nul 2>nul
if errorlevel 1 (
	echo Node.js was not found. Install Node.js 20 or newer from https://nodejs.org and run this file again.
	pause
	exit /b 1
)

netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
	echo Transport Simulator is already running. Opening %URL%
	start "" "%URL%"
	exit /b 0
)

rem Reinstall only when dependencies are missing or package-lock.json changed.
set "NEED_INSTALL="
if not exist "node_modules\" set "NEED_INSTALL=1"
if not exist "%STAMP%" set "NEED_INSTALL=1"
if not defined NEED_INSTALL (
	fc /b package-lock.json "%STAMP%" >nul 2>nul || set "NEED_INSTALL=1"
)
if defined NEED_INSTALL (
	echo Installing dependencies...
	call npm.cmd install --no-audit --no-fund
	if errorlevel 1 (
		echo Dependency installation failed. Check your internet connection and try again.
		pause
		exit /b 1
	)
	copy /y package-lock.json "%STAMP%" >nul
)

echo Building the app...
call npm.cmd run build
if errorlevel 1 (
	if exist "dist\index.html" (
		echo Build failed. Starting the previous build instead.
	) else (
		echo Build failed and no previous build exists.
		pause
		exit /b 1
	)
)

echo.
echo Starting Transport Simulator at %URL%
echo Keep this window open while using the app. Close it to stop.
echo.
start "" /min cmd /c "timeout /t 3 /nobreak >nul & start %URL%"
call npm.cmd run preview -- --port %PORT% --strictPort
pause
