@echo off
cd /d "%~dp0"
for /f "tokens=*" %%i in ('fnm env --use-on-cd --shell cmd') do %%i
start "" "http://localhost:5173"
npm run dev
