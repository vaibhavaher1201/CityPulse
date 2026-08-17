@echo off
setlocal
title CityPulse - Set up the production database
cd /d "%~dp0"

REM ===========================================================================
REM  Points Prisma at your cloud database (Neon) and sets it up from scratch:
REM  PostGIS extensions, tables, spatial indexes, and the Nashik seed data.
REM
REM  Run this once after creating the Neon project, and again whenever the
REM  schema changes.
REM ===========================================================================

call :AddPath

echo.
echo  ================================================================
echo    CityPulse  -  Production database setup
echo  ================================================================
echo.
echo   From your Neon dashboard, Connection Details, copy BOTH strings.
echo   They look like:
echo.
echo     Pooled:    postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/db?sslmode=require
echo     Direct:    postgresql://user:pass@ep-xxx.region.aws.neon.tech/db?sslmode=require
echo.
echo   The difference is the word "pooler" in the host. Migrations need the
echo   direct one; the running app needs the pooled one.
echo.

set "POOLED="
set /p POOLED="   Pooled connection string: "
if "%POOLED%"=="" goto no_input

set "DIRECT="
set /p DIRECT="   Direct connection string: "
if "%DIRECT%"=="" goto no_input

set "DATABASE_URL=%POOLED%"
set "DIRECT_DATABASE_URL=%DIRECT%"

echo.
echo  [..] Checking the connection...
call npx tsx scripts/wait-for-db.ts
if errorlevel 1 goto unreachable

echo.
echo  [..] Applying migrations...
call npx prisma migrate deploy
if errorlevel 1 goto migrate_failed

echo.
echo  [..] Creating spatial triggers and GiST indexes...
call npx tsx scripts/apply-sql.ts prisma/sql/02_postgis_setup.sql
if errorlevel 1 goto postgis_failed

echo.
echo   Seeding replaces all existing issues with the Nashik demo data.
choice /c YN /m "Seed the production database now"
if errorlevel 2 goto skip_seed

call npx tsx prisma/seed.ts
if errorlevel 1 goto seed_failed

:skip_seed
echo.
echo  ================================================================
echo    Production database is ready.
echo  ================================================================
echo.
echo    Now set these in Vercel, Settings, Environment Variables:
echo.
echo      DATABASE_URL          the POOLED string
echo      DIRECT_DATABASE_URL   the DIRECT string
echo      JWT_SECRET            a long random string
echo      OTP_DEV_MODE          true
echo      STORAGE_DRIVER        s3
echo      S3_BUCKET, S3_ENDPOINT, S3_ACCESS_KEY_ID,
echo      S3_SECRET_ACCESS_KEY, S3_PUBLIC_BASE_URL
echo.
echo    See DEPLOY.md for where each value comes from.
echo.
pause
exit /b 0

:no_input
echo.
echo  [X] Both connection strings are needed.
goto fail

:unreachable
echo.
echo  [X] Could not reach that database.
echo      Check the string was pasted whole, including ?sslmode=require
goto fail

:migrate_failed
echo.
echo  [X] Migrations failed.
echo      If it mentions PostGIS, open the Neon SQL editor and run:
echo          CREATE EXTENSION IF NOT EXISTS postgis;
echo          CREATE EXTENSION IF NOT EXISTS pg_trgm;
echo      then run this script again.
goto fail

:postgis_failed
echo.
echo  [X] Spatial setup failed. See the output above.
goto fail

:seed_failed
echo.
echo  [X] Seeding failed. See the output above.
goto fail

:fail
echo.
pause
exit /b 1

:AddPath
set "PATH=%PATH%;%ProgramFiles%\nodejs"
set "PATH=%PATH%;%APPDATA%\npm"
exit /b 0
