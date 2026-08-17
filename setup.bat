@echo off
title CityPulse - Setup
cd /d "%~dp0"

REM ===========================================================================
REM  CityPulse setup for Windows.
REM
REM  Checks what you already have and installs only what is missing, then sets
REM  up the project: .env, npm packages, PostGIS database, migrations, seed.
REM
REM  Written in a flat goto style on purpose. Nested if/else blocks in cmd are
REM  fragile once escaped characters get involved, so this file avoids them.
REM ===========================================================================

echo.
echo  ================================================================
echo    CityPulse  -  Crowd-powered city problem mapping  -  Nashik
echo  ================================================================
echo.

REM Make sure the usual install locations are visible to this window, without
REM ever discarding the PATH that is already here.
call :AddPath

net session >nul 2>&1
if %errorlevel% equ 0 set "IS_ADMIN=1"
if not defined IS_ADMIN set "IS_ADMIN=0"


echo  ---------------------------------------------------------------
echo   STEP 1 of 7  -  Checking required software
echo  ---------------------------------------------------------------

REM ---------------------------------------------------------------- Node.js
where node >nul 2>&1
if %errorlevel% equ 0 goto have_node

echo  [..] Node.js not found. Installing Node.js LTS...
call :NeedWinget
if errorlevel 1 goto no_winget
winget install -e --silent --accept-source-agreements --accept-package-agreements --id OpenJS.NodeJS.LTS
call :AddPath
where node >nul 2>&1
if %errorlevel% equ 0 goto have_node
echo  [X] Node.js was installed but is not on PATH in this window.
echo      Close this window, open a new one, and run setup.bat again.
goto fail

:have_node
for /f "tokens=*" %%v in ('node -v 2^>nul') do set "NODEV=%%v"
echo  [ok] Node.js %NODEV%

REM ---------------------------------------------------------------- npm
where npm >nul 2>&1
if %errorlevel% equ 0 goto have_npm
echo  [X] npm was not found even though Node.js is present.
echo      Reinstall Node.js from https://nodejs.org and try again.
goto fail
:have_npm
echo  [ok] npm

REM ---------------------------------------------------------------- Git
where git >nul 2>&1
if %errorlevel% equ 0 goto have_git

echo  [..] Git not found. Installing...
call :NeedWinget
if errorlevel 1 goto no_winget
winget install -e --silent --accept-source-agreements --accept-package-agreements --id Git.Git
call :AddPath

:have_git
echo  [ok] Git

REM ---------------------------------------------------------------- Docker
where docker >nul 2>&1
if %errorlevel% equ 0 goto have_docker

echo  [..] Docker not found on PATH.
if "%IS_ADMIN%"=="0" goto docker_needs_admin

call :NeedWinget
if errorlevel 1 goto no_winget
echo  [..] Installing Docker Desktop. This is a large download, please wait...
winget install -e --silent --accept-source-agreements --accept-package-agreements --id Docker.DockerDesktop
if errorlevel 1 goto docker_install_failed
echo.
echo  [!] Docker Desktop has been installed.
echo      RESTART YOUR COMPUTER, start Docker Desktop, wait until it reports
echo      "Running", then run setup.bat again.
echo.
pause
exit /b 0

:have_docker
echo  [ok] Docker Desktop
echo.


echo  ---------------------------------------------------------------
echo   STEP 2 of 7  -  Docker engine
echo  ---------------------------------------------------------------

docker info >nul 2>&1
if %errorlevel% equ 0 goto docker_running

echo  [..] Docker is installed but the engine is not running.
echo  [..] Starting Docker Desktop...
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" >nul 2>&1
set "WAITED=0"

:wait_docker
timeout /t 5 /nobreak >nul
set /a WAITED+=5
docker info >nul 2>&1
if %errorlevel% equ 0 goto docker_running
if %WAITED% geq 180 goto docker_timeout
echo      waiting for the Docker engine... %WAITED%s
goto wait_docker

:docker_running
echo  [ok] Docker engine is running.
echo.


echo  ---------------------------------------------------------------
echo   STEP 3 of 7  -  Environment file
echo  ---------------------------------------------------------------

if exist ".env" goto env_exists

copy /y ".env.example" ".env" >nul
if errorlevel 1 goto env_failed
echo  [ok] Created .env from .env.example

powershell -NoProfile -Command "$s = -join ((1..64) | ForEach-Object { '0123456789abcdef'[(Get-Random -Maximum 16)] }); (Get-Content '.env') -replace '^JWT_SECRET=.*', ('JWT_SECRET=\"' + $s + '\"') | Set-Content '.env'"
if errorlevel 1 goto env_nosecret
echo  [ok] Generated a random JWT_SECRET.
goto env_done

:env_nosecret
echo  [!] Could not auto-generate JWT_SECRET. Open .env and set any long
echo      random string as the value, then continue.
goto env_done

:env_exists
echo  [ok] .env already exists, leaving it untouched.

:env_done
echo.


echo  ---------------------------------------------------------------
echo   STEP 4 of 7  -  Node packages
echo  ---------------------------------------------------------------
echo  [..] Running npm install.
echo       First run downloads a few hundred packages and takes several
echo       minutes. The window will look idle. That is normal - please wait.
echo.
call npm install --no-fund --no-audit
if errorlevel 1 goto npm_failed
echo  [ok] Packages installed.

REM Generate the Prisma client explicitly. npm's postinstall hook normally
REM handles this, but it is skipped in some npm configurations - and nothing
REM downstream works without it.
echo  [..] Generating the Prisma client...
call npx prisma generate
if errorlevel 1 goto generate_failed
echo  [ok] Prisma client generated.
echo.


echo  ---------------------------------------------------------------
echo   STEP 5 of 7  -  PostgreSQL + PostGIS container
echo  ---------------------------------------------------------------
call docker compose up -d
if errorlevel 1 goto compose_failed
echo  [..] Waiting for Postgres to accept connections...
call npx tsx scripts/wait-for-db.ts
if errorlevel 1 goto db_failed
echo.


echo  ---------------------------------------------------------------
echo   STEP 6 of 7  -  Schema, PostGIS setup, seed data
echo  ---------------------------------------------------------------
echo  [..] Applying migrations...
call npx prisma migrate dev --name init
if errorlevel 1 goto migrate_failed

echo  [..] Creating spatial triggers and GiST indexes...
call npm run db:postgis
if errorlevel 1 goto postgis_failed

echo  [..] Seeding Nashik wards, departments, categories and demo issues...
call npm run db:seed
if errorlevel 1 goto seed_failed
echo.


echo  ---------------------------------------------------------------
echo   STEP 7 of 7  -  Verifying
echo  ---------------------------------------------------------------
call npx tsx tests/verify.ts
echo.

echo  ================================================================
echo    Setup complete.
echo  ================================================================
echo.
echo    Start the app:        dev.bat        or:  npm run dev
echo    Then open:            http://localhost:3000
echo.
echo    Staff login:          admin@nmc.gov.in  /  citypulse123
echo    Citizen login:        any phone number - the OTP code is printed
echo                          in the window running the dev server.
echo.
echo    Inspect the data:     npm run db:studio
echo    Stop the database:    npm run db:down
echo.

choice /c YN /m "Start the development server now"
if errorlevel 2 goto finished
echo.
echo  Starting on http://localhost:3000   -   press Ctrl+C to stop
echo.
call npm run dev

:finished
exit /b 0


REM =========================================================================
REM  Failure exits
REM =========================================================================

:no_winget
echo.
echo  [X] winget - the Windows package installer - is not available.
echo.
echo      Install "App Installer" from the Microsoft Store, then re-run this.
echo      Or install the missing tool by hand and re-run:
echo        Node.js LTS     https://nodejs.org/en/download
echo        Git             https://git-scm.com/download/win
echo        Docker Desktop  https://www.docker.com/products/docker-desktop/
goto fail

:docker_needs_admin
echo.
echo  [X] Docker Desktop is missing and this window is not elevated.
echo      Close it, right-click setup.bat, choose "Run as administrator".
goto fail

:docker_install_failed
echo.
echo  [X] The Docker Desktop install did not complete.
echo      Install it manually and re-run this script:
echo      https://www.docker.com/products/docker-desktop/
goto fail

:docker_timeout
echo.
echo  [X] The Docker engine did not start within 3 minutes.
echo      Open Docker Desktop, wait until it reports "Running",
echo      then run setup.bat again.
goto fail

:env_failed
echo.
echo  [X] Could not create .env - is .env.example missing?
goto fail

:npm_failed
echo.
echo  [X] npm install failed. The reason is in the output above.
echo      A rerun often fixes a network hiccup.
goto fail

:generate_failed
echo.
echo  [X] "prisma generate" failed.
echo      It downloads a query engine on first run, so this is usually a
echo      network or proxy problem. Try again, or run it by hand:
echo        npx prisma generate
goto fail

:compose_failed
echo.
echo  [X] Could not start the database container.
echo      Most common cause: something else is already using port 5433.
echo      Pick a free port in docker-compose.yml and set the same port in
echo      DATABASE_URL inside .env, then re-run.
goto fail

:db_failed
echo.
echo  [X] Postgres never became reachable.
echo      Check the container with:  docker compose logs db
goto fail

:migrate_failed
echo.
echo  [X] Migrations failed. See the output above.
echo.
echo      If it mentions "Drift detected", the database has leftover state
echo      from an earlier attempt. There is no real data yet, so the quickest
echo      fix is to wipe the container and start clean:
echo.
echo          docker compose down -v
echo          setup.bat
echo.
goto fail

:postgis_failed
echo.
echo  [X] PostGIS setup failed. See the output above.
goto fail

:seed_failed
echo.
echo  [X] Seeding failed. See the output above.
goto fail

:fail
echo.
pause
exit /b 1


REM =========================================================================
REM  Helpers
REM =========================================================================

:AddPath
REM Append the standard install locations. Never replaces the existing PATH -
REM an earlier version of this script did, and it made winget disappear.
set "PATH=%PATH%;%ProgramFiles%\nodejs"
set "PATH=%PATH%;%ProgramFiles%\Git\cmd"
set "PATH=%PATH%;%ProgramFiles%\Docker\Docker\resources\bin"
set "PATH=%PATH%;%LOCALAPPDATA%\Microsoft\WindowsApps"
set "PATH=%PATH%;%APPDATA%\npm"
exit /b 0

:NeedWinget
where winget >nul 2>&1
if %errorlevel% equ 0 exit /b 0
call :AddPath
where winget >nul 2>&1
if %errorlevel% equ 0 exit /b 0
exit /b 1
