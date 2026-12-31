@echo off
cd /d "%~dp0"
set "PY="
py -3 -c "" >nul 2>&1 && set "PY=py -3"
if not defined PY python -c "" >nul 2>&1 && set "PY=python"
if not defined PY (
  echo Python is not installed. Get it from https://www.python.org/downloads/
  echo During setup tick "Add python.exe to PATH", then run PLAY.bat again.
  pause
  exit /b 1
)
%PY% start.py %*
if errorlevel 1 pause
