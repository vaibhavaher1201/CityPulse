@echo off
title CityPulse - Dev server
cd /d "%~dp0"

REM Day-to-day launcher. Assumes setup.bat has been run once already.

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
echo  [..] Making sure the database container is running...
call docker compose up -d
if errorlevel 1 goto compose_failed
call npx tsx scripts/wait-for-db.ts
if errorlevel 1 goto db_failed

echo.
echo  CityPulse is starting at http://localhost:3000
echo  Citizen OTP codes appear in this window. Press Ctrl+C to stop.
echo.
call npm run dev
exit /b 0


:no_modules
echo  [X] Packages are not installed yet. Run setup.bat first.
goto fail

:no_env
echo  [X] No .env file found. Run setup.bat first.
goto fail

:docker_timeout
echo  [X] Docker did not start within 3 minutes.
echo      Open Docker Desktop, wait for "Running", then try again.
goto fail

:compose_failed
echo  [X] Could not start the database container.
echo      Check with:  docker compose logs db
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
