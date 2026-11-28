@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\generate-keys.ps1"
pause
