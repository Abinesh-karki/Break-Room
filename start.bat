@echo off
title The Breakroom - QR ordering
cd /d "%~dp0"

rem Change the PINs here
set OWNER_PIN=4821
set KITCHEN_PIN=2580
set PORT=3000

rem Stop any old copy of the app still running on this port
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do (
  echo Stopping old copy of the app...
  taskkill /PID %%p /F >nul 2>&1
)

rem Let phones on the Wi-Fi reach the app (asks Windows once for permission)
netsh advfirewall firewall show rule name="Breakroom QR ordering" >nul 2>&1
if errorlevel 1 (
  echo Setting up Windows Firewall so phones can connect. Click Yes if Windows asks.
  call "%~dp0allow-phones.bat" auto
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist node_modules\pg (
  echo Installing for the first time, please wait...
  call npm install
)

echo.
echo The Breakroom is starting. Keep this window open while the cafe is running.
echo Kitchen: http://localhost:%PORT%/kitchen.html
echo Owner:   http://localhost:%PORT%/owner.html
echo On phones on the same Wi-Fi, use this computer's address below with :%PORT%
ipconfig | findstr /c:"IPv4"
echo Owner PIN: %OWNER_PIN%   Kitchen PIN: %KITCHEN_PIN%
echo.

start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:%PORT%/kitchen.html & start http://localhost:%PORT%/owner.html"
node server.js
pause
