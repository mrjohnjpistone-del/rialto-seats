@echo off
title Rialto Seats
cd /d "%~dp0app"
curl -s -m 2 http://127.0.0.1:8090/health 2>nul | find "rialto-seats" >nul && goto show
netsh advfirewall firewall show rule name=RialtoSeats >nul 2>&1 && goto run
echo First time on this laptop: Windows will ask for permission. Please click Yes.
powershell -NoProfile -Command "Start-Process netsh -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList 'advfirewall firewall add rule name=RialtoSeats dir=in action=allow protocol=TCP localport=8090 remoteip=localsubnet'"
:run
set KEEP_AWAKE=1
set OPEN=1
set PORT=8090
node.exe server.js
echo.
echo Rialto Seats has stopped. Close this window and start it again.
pause
exit /b
:show
set /p K=<data\open-key.txt
start "" "http://localhost:8090/start?k=%K%"
exit /b
