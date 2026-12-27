@echo off
setlocal
set "VALUATION_REPO=%~dp0."
set "RESEARCH_VIEW=valuation"
if not exist "%~dp0..\industry-profit-pool\Start-Research.cmd" (
  echo Put industry-profit-pool next to this project. See docs\rolling-study.md.
  pause
  exit /b 1
)
call "%~dp0..\industry-profit-pool\Start-Research.cmd"
exit /b %errorlevel%
