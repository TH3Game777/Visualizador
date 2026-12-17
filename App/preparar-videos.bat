@echo off
setlocal
where node >nul 2>&1
if errorlevel 1 (
  echo Instala Node.js 24 o posterior.
  exit /b 1
)
node "%~dp0prepare-videos.mjs"
exit /b %errorlevel%
