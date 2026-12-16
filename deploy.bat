@echo off
setlocal
title Commit and deploy Transport Simulator
cd /d "%~dp0"

where git >nul 2>nul
if errorlevel 1 (
	echo Git was not found. Install Git and try again.
	exit /b 1
)
where npm.cmd >nul 2>nul
if errorlevel 1 (
	echo npm was not found. Install Node.js 20 or newer and try again.
	exit /b 1
)

set "BRANCH="
for /f "delims=" %%B in ('git branch --show-current') do set "BRANCH=%%B"
if not "%BRANCH%"=="main" (
	echo Switch to the main branch before deploying. No changes were committed.
	exit /b 1
)

echo The following changes will be committed, including previously staged changes:
git status --short --untracked-files=all
if errorlevel 1 exit /b 1
echo.
echo Review the list for secrets and files you do not want to publish.
echo All non-ignored changes present after validation will be included.
choice /c YN /n /m "Continue and push to origin/main? [Y/N] "
if errorlevel 2 (
	echo Deployment cancelled.
	exit /b 0
)
if errorlevel 1 goto validate
echo Could not read confirmation.
exit /b 1

:validate
echo.
echo Checking imports...
call npm.cmd run check:imports
if errorlevel 1 goto validation_failed
echo Running tests...
call npm.cmd test
if errorlevel 1 goto validation_failed
echo Building the app...
call npm.cmd run build
if errorlevel 1 goto validation_failed

git add -A
if errorlevel 1 (
	echo Could not stage changes.
	exit /b 1
)
git diff --cached --quiet
if errorlevel 2 (
	echo Could not inspect staged changes.
	exit /b 1
)
if errorlevel 1 (
	git commit -m "Update application"
	if errorlevel 1 (
		echo Commit failed. Staged changes have been left in place.
		exit /b 1
	)
) else (
	echo No changes to commit. Existing local commits will still be pushed.
)

git push origin main
if errorlevel 1 (
	echo Push failed. Any new commit remains local; resolve the error and retry.
	exit /b 1
)
echo Push complete. New commits pushed to main trigger the GitHub Pages workflow.
echo Check the GitHub Actions page for deployment status.
exit /b 0

:validation_failed
echo Validation failed. No changes were staged or committed by this script.
exit /b 1
