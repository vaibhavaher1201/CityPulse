@echo off
title CityPulse - Android app
cd /d "%~dp0"

REM ===========================================================================
REM  Starts the Expo dev server for the Android app.
REM
REM  The API server must be running separately, and must be reachable from your
REM  phone. Use dev-lan.bat for that, NOT dev.bat - plain `next dev` only
REM  listens on localhost, which a phone cannot reach.
REM ===========================================================================

call :AddPath

if not exist "mobile\node_modules" goto install
goto start

:install
echo.
echo  [..] First run - installing the app's packages.
echo       This takes several minutes. Please wait.
echo.
cd mobile
call npm install --no-fund --no-audit
if errorlevel 1 goto install_failed
cd ..
echo  [ok] Packages installed.

:start
echo.
echo  ---------------------------------------------------------------
echo   Before you scan the QR code, check all three:
echo  ---------------------------------------------------------------
echo    1. dev-lan.bat is running in another window
echo    2. Your phone is on the SAME Wi-Fi as this PC
echo    3. "Expo Go" is installed from the Play Store
echo  ---------------------------------------------------------------
echo.
echo   Your PC's addresses on this network:
ipconfig | findstr /c:"IPv4"
echo.
echo   The app auto-detects the server from Expo's own connection,
echo   so you should not need to type any of these in.
echo.

cd mobile
call npx expo start
exit /b 0

:install_failed
echo.
echo  [X] Installing the app's packages failed. See the output above.
cd ..
pause
exit /b 1

:AddPath
set "PATH=%PATH%;%ProgramFiles%\nodejs"
set "PATH=%PATH%;%APPDATA%\npm"
exit /b 0
