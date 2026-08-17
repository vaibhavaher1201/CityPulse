@echo off
title CityPulse - Server (phone-accessible)
cd /d "%~dp0"

REM Same as dev.bat, but binds the server to every network interface so your
REM phone can reach it over Wi-Fi. Plain `next dev` listens only on localhost,
REM and "localhost" on a phone means the phone itself.

call :AddPath

if not exist "node_modules" goto no_modules
if not exist ".env" goto no_env

docker info >nul 2>&1
if %errorlevel% equ 0 goto db_up

echo  [..] Starting Docker Desktop...
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" >nul 2>&1
set "WAITED=0"

:wait_docker
timeout /t 5 /nobreak >nul
set /a WAITED+=5
docker info >nul 2>&1
if %errorlevel% equ 0 goto db_up
if %WAITED% geq 180 goto docker_timeout
echo      waiting for Docker... %WAITED%s
goto wait_docker

:db_up
call docker compose up -d
if errorlevel 1 goto compose_failed
call npx tsx scripts/wait-for-db.ts
if errorlevel 1 goto db_failed

echo.
echo  ---------------------------------------------------------------
echo   Server reachable at these addresses:
echo  ---------------------------------------------------------------
echo     On this PC:   http://localhost:3000
ipconfig | findstr /c:"IPv4"
echo     ...on port 3000 from your phone
echo  ---------------------------------------------------------------
echo.
echo   If the phone cannot connect, Windows Firewall is the usual cause.
echo   Allow Node.js on Private networks when prompted, or run once as
echo   administrator:
echo.
echo     netsh advfirewall firewall add rule name="CityPulse 3000" ^
echo       dir=in action=allow protocol=TCP localport=3000
echo.
echo   OTP codes appear in this window. Press Ctrl+C to stop.
echo.

call npm run dev:lan
exit /b 0

:no_modules
echo  [X] Packages are not installed. Run setup.bat first.
goto fail
:no_env
echo  [X] No .env file. Run setup.bat first.
goto fail
:docker_timeout
echo  [X] Docker did not start within 3 minutes.
goto fail
:compose_failed
echo  [X] Could not start the database container.
goto fail
:db_failed
echo  [X] Postgres is not reachable.
goto fail

:fail
echo.
pause
exit /b 1

:AddPath
set "PATH=%PATH%;%ProgramFiles%\nodejs"
set "PATH=%PATH%;%ProgramFiles%\Docker\Docker\resources\bin"
set "PATH=%PATH%;%APPDATA%\npm"
exit /b 0
