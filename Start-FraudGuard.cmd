@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-FraudGuard.ps1" -Port 8097 -LocalDemoLogin -StoreDirectory "%LOCALAPPDATA%\FraudGuard-DesktopDemo"
pause
