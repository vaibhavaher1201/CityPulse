@echo off
title CityPulse - Clean start
cd /d "%~dp0"

REM Wipes the database container and its volume, then runs the full setup
REM again from scratch. Use this when a migration fails with "Drift detected"
REM or the database is otherwise in a confusing half-built state.

echo.
echo  ================================================================
echo    CityPulse  -  Clean start
echo  ================================================================
echo.
echo   This deletes the CityPulse database container and its data,
echo   then runs setup.bat again from a clean slate.
echo.
echo   Your local PostgreSQL 18 on port 5432 is NOT touched.
echo.

choice /c YN /m "Continue"
if errorlevel 2 goto cancelled

echo.
echo  [..] Removing the CityPulse container and volume...
call docker compose down -v
echo  [ok] Cleaned.
echo.
echo  [..] Handing over to setup.bat...
echo.
call setup.bat
exit /b 0

:cancelled
echo.
echo  Cancelled. Nothing was changed.
pause
exit /b 0
