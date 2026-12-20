@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  where fnm >nul 2>nul
  if not errorlevel 1 (
    for /f "tokens=*" %%i in ('fnm env --use-on-cd --shell cmd') do %%i
  )
)
npm start
