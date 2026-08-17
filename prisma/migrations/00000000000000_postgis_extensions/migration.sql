-- Must run before the table migration: the Issue/Report/Ward tables declare
-- geography/geometry columns, which do not exist until PostGIS is installed.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
