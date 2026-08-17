-- CityPulse — PostGIS spatial setup.
--
-- Applied by `npm run db:postgis` after `prisma migrate dev`. Everything here is
-- idempotent, so re-running it is safe. Prisma cannot express GiST indexes or
-- triggers, so they live here rather than in a generated migration.

-- ---------------------------------------------------------------- sync triggers
--
-- Prisma writes lat/lng as plain floats and leaves the `location` geography column
-- null. These triggers derive `location` from lat/lng on every insert and update, so
-- ordinary Prisma `create()` / `update()` calls keep the spatial column correct with
-- no raw SQL at the call site.

CREATE OR REPLACE FUNCTION citypulse_sync_location() RETURNS trigger AS $$
BEGIN
  IF NEW.lat IS NOT NULL AND NEW.lng IS NOT NULL THEN
    NEW.location := ST_SetSRID(ST_MakePoint(NEW.lng, NEW.lat), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS issue_sync_location ON "Issue";
CREATE TRIGGER issue_sync_location
  BEFORE INSERT OR UPDATE OF lat, lng ON "Issue"
  FOR EACH ROW EXECUTE FUNCTION citypulse_sync_location();

DROP TRIGGER IF EXISTS report_sync_location ON "Report";
CREATE TRIGGER report_sync_location
  BEFORE INSERT OR UPDATE OF lat, lng ON "Report"
  FOR EACH ROW EXECUTE FUNCTION citypulse_sync_location();

-- Backfill anything inserted before the trigger existed.
UPDATE "Issue"  SET lat = lat WHERE location IS NULL;
UPDATE "Report" SET lat = lat WHERE location IS NULL;

-- ---------------------------------------------------------------- spatial indexes
--
-- The dedupe candidate query runs on every single submission and hits
-- issue_location_gix + Issue_categoryId_status_firstReportedAt_idx. These are not
-- optional; without them the app degrades to a sequential scan per report.

CREATE INDEX IF NOT EXISTS issue_location_gix  ON "Issue"  USING GIST (location);
CREATE INDEX IF NOT EXISTS report_location_gix ON "Report" USING GIST (location);
CREATE INDEX IF NOT EXISTS ward_boundary_gix   ON "Ward"   USING GIST (boundary);

-- Trigram index for the text-similarity signal in dedupe scoring.
CREATE INDEX IF NOT EXISTS issue_title_trgm ON "Issue" USING GIN (title gin_trgm_ops);

-- ---------------------------------------------------------------- helper
--
-- Resolve a point to its ward. Returns NULL outside every boundary, which the
-- application treats as "outside city limits" and rejects.

CREATE OR REPLACE FUNCTION citypulse_ward_at(p_city_id text, p_lat double precision, p_lng double precision)
RETURNS text AS $$
  SELECT w.id
  FROM "Ward" w
  WHERE w."cityId" = p_city_id
    AND w.boundary IS NOT NULL
    AND ST_Contains(w.boundary, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326))
  LIMIT 1;
$$ LANGUAGE sql STABLE;
