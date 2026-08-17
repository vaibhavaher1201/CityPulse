@echo off
setlocal
title CityPulse - Build Android APK
cd /d "%~dp0"

REM ===========================================================================
REM  Builds an installable .apk in Expo's cloud and gives you a download link.
REM
REM  A standalone APK has no dev server telling it where the API lives, so the
REM  server address must be baked in at build time. This script finds your PC's
REM  Wi-Fi address and writes it into mobile\app.json for you.
REM ===========================================================================

call :AddPath

echo.
echo  ================================================================
echo    CityPulse  -  Build an installable Android app
echo  ================================================================
echo.

REM ---------------------------------------------------------------- server URL
echo  ---------------------------------------------------------------
echo   STEP 1 of 3  -  Server address
echo  ---------------------------------------------------------------
echo.
echo   The app runs in DEMO MODE by default: everything is stored on the
echo   phone, with no server, no database and no internet. If that is all
echo   you need, just press Enter to skip this.
echo.
echo   Only fill this in if you want the app to talk to a real CityPulse
echo   server. It can also be set later inside the app, under Settings,
echo   with no rebuild.
echo.
ipconfig | findstr /c:"IPv4"
echo.

set "APIURL="
set /p APIURL="   Server address, or Enter to skip: "

if "%APIURL%"=="" goto skip_url

REM A bare IP gets turned into a full URL with the Next.js port.
echo %APIURL% | findstr /b /c:"http" >nul
if %errorlevel% equ 0 goto url_ready
set "APIURL=http://%APIURL%:3000"

:url_ready
echo.
echo  [..] Writing "%APIURL%" into mobile\app.json
powershell -NoProfile -Command "$p='mobile/app.json'; $j = Get-Content $p -Raw | ConvertFrom-Json; $j.expo.extra.apiUrl = '%APIURL%'; ($j | ConvertTo-Json -Depth 30) | Set-Content $p -Encoding UTF8"
if errorlevel 1 goto write_failed
echo  [ok] Saved.
goto step2

:skip_url
echo.
echo  [ok] Building in demo mode - no server needed.
echo.

:step2

REM ---------------------------------------------------------------- eas-cli
echo  ---------------------------------------------------------------
echo   STEP 2 of 3  -  Expo build tools
echo  ---------------------------------------------------------------

where eas >nul 2>&1
if %errorlevel% equ 0 goto have_eas
echo  [..] Installing eas-cli...
call npm install -g eas-cli
if errorlevel 1 goto eas_failed
call :AddPath

:have_eas
echo  [ok] eas-cli ready.

cd mobile

REM expo-build-properties was added so the app is allowed to talk to a plain
REM http:// address. Android blocks cleartext traffic in release builds by
REM default, which would make every request fail with no useful error.
if exist "node_modules\expo-build-properties" goto have_deps
echo  [..] Installing packages...
call npm install --no-fund --no-audit
if errorlevel 1 goto deps_failed

:have_deps
REM expo-asset is a dependency of `expo` itself, but adding other packages can
REM leave npm's tree without it. Metro needs it to build the default config, and
REM its absence shows up as a bare "required package cannot be found".
REM
REM `npx expo install` is used rather than `npm install` throughout: it asks
REM Expo which version matches the installed SDK, where plain npm would happily
REM fetch a release built for a completely different one.
if exist "node_modules\expo-asset" goto align_versions
echo  [..] Restoring the missing expo-asset package...
call npx expo install expo-asset
if errorlevel 1 goto deps_failed

:align_versions
echo  [..] Aligning package versions with the Expo SDK...
call npx expo install --fix
echo.

:check_login
call eas whoami >nul 2>&1
if %errorlevel% equ 0 goto logged_in
echo  [..] Signing in to Expo...
call eas login
if errorlevel 1 goto login_failed

:logged_in
for /f "tokens=*" %%u in ('eas whoami 2^>nul') do echo  [ok] Signed in as %%u
echo.

REM ---------------------------------------------------------------- build
echo  ---------------------------------------------------------------
echo   STEP 3 of 3  -  Cloud build
echo  ---------------------------------------------------------------
echo.
echo   This takes 10-20 minutes. You can close this window - the build
echo   keeps running and the link stays on your Expo dashboard.
echo.
echo   If asked to generate a new Android Keystore, answer Yes. Expo
echo   stores it for you and reuses it for every future build.
echo.

call eas build -p android --profile preview
if errorlevel 1 goto build_failed

echo.
echo  ================================================================
echo    Build finished.
echo  ================================================================
echo.
echo    Open the link above on your phone and tap download.
echo    Android will warn about an unknown source - allow it, since
echo    you built this app yourself.
echo.
echo    In demo mode the app works straight away, anywhere, with no
echo    server and no internet. Everything is stored on the phone.
echo.
cd ..
pause
exit /b 0


:write_failed
echo  [X] Could not update mobile\app.json.
echo      Open it yourself and set  "apiUrl": "%APIURL%"
goto fail

:eas_failed
echo  [X] Could not install eas-cli. Try running this as administrator.
goto fail

:deps_failed
echo  [X] Installing packages failed.
cd ..
goto fail

:login_failed
echo  [X] Expo sign-in failed.
cd ..
goto fail

:build_failed
echo.
echo  [!] The build command stopped.
echo.
echo      If the output above says "Command must be re-run to pick up new
echo      updates configuration", nothing is wrong - EAS just finished a
echo      one-time setup step. Simply run build-apk.bat again.
echo.
echo      Otherwise, the Expo link in the output above has the full log,
echo      and that is where the real reason will be.
cd ..
goto fail

:fail
echo.
pause
exit /b 1

:AddPath
set "PATH=%PATH%;%ProgramFiles%\nodejs"
set "PATH=%PATH%;%APPDATA%\npm"
exit /b 0
