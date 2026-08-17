@echo off
title CityPulse - Reset database
cd /d "%~dp0"

echo.
echo  This DELETES the CityPulse database volume and rebuilds it from scratch:
echo    - all reports, issues and accounts are lost
echo    - schema, PostGIS setup and Nashik seed data are recreated
echo.
choice /c YN /m "Continue"
if errorlevel 2 exit /b 0

echo.
call docker compose down -v
call docker compose up -d
call npx tsx scripts/wait-for-db.ts
REM `migrate dev` rather than `migrate deploy`: on a machine where the init
REM migration has not been generated yet, deploy would have nothing to apply.
call npx prisma migrate dev --name init
call npm run db:postgis
call npm run db:seed

echo.
echo  Database reset and reseeded.
pause
