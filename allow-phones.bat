@echo off
rem Lets phones on your Wi-Fi reach The Breakroom app (opens Windows Firewall port 3000). Run once.
net session >nul 2>&1
if errorlevel 1 (
  echo Asking Windows for permission...
  if "%1"=="" (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  ) else (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%1' -Verb RunAs -Wait"
  )
  exit /b
)
netsh advfirewall firewall delete rule name="Breakroom QR ordering" >nul 2>&1
netsh advfirewall firewall add rule name="Breakroom QR ordering" dir=in action=allow protocol=TCP localport=3000 profile=any
echo.
echo Done. Phones on the same Wi-Fi can now open the app.
echo This computer's Wi-Fi address:
ipconfig | findstr /c:"IPv4"
if /i not "%1"=="auto" pause
