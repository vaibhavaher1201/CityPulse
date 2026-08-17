# CityPulse — Nashik

Crowd-powered city problem mapping. Citizens report civic issues with a photo and GPS; the city gets one master issue per real-world problem instead of fifty duplicate tickets.

Full design: [PLAN.md](./PLAN.md).

---

## Quick start (Windows)

Double-click **`setup.bat`**.

It checks what you already have and only installs what's missing (Node.js, Git, Docker Desktop), then creates `.env`, installs packages, starts PostGIS in Docker, runs migrations, seeds Nashik, and verifies the result.

> **Already have Docker Desktop?** Nothing to do — the script detects it, skips the install, and starts the engine if it isn't running.
>
> **Don't have Docker Desktop?** Right-click → *Run as administrator*, because that one install needs elevation and a reboot afterwards. The script will tell you when to re-run it. Node and Git install fine without admin.

Afterwards, day to day:

| Script | What it does |
|---|---|
| `dev.bat` | Starts Docker + the dev server on http://localhost:3000 |
| `dev-lan.bat` | Same, but reachable from your phone over Wi-Fi |
| `mobile.bat` | Starts the Expo dev server for the Android app |
| `reset-db.bat` | Wipes the database and reseeds it |
| `clean-start.bat` | Wipes everything and re-runs setup |

### Manual equivalent

```bash
copy .env.example .env       # then set JWT_SECRET
npm install
docker compose up -d
npx tsx scripts/wait-for-db.ts
npx prisma migrate dev --name init
npm run db:postgis           # triggers + GiST indexes
npm run db:seed
npm run dev
```

### Database ports

CityPulse's container is published on **host port 5433**, not the Postgres default 5432, so a locally installed PostgreSQL can keep running alongside it.

| Server | Port | User / password | Database |
|---|---|---|---|
| Your local PostgreSQL | 5432 | your own | your own |
| CityPulse container | **5433** | `citypulse` / `citypulse` | `citypulse` |

To browse CityPulse data in pgAdmin, add a **new** server pointing at `localhost:5433` with user `citypulse`, password `citypulse`. Or just run `npm run db:studio`.

### Logins after seeding

- **Staff:** `admin@nmc.gov.in` / `citypulse123` (also one head per department, e.g. `public-works@nmc.gov.in`)
- **Citizen:** any phone number. `OTP_DEV_MODE=true` prints the code in the dev-server terminal instead of sending an SMS.

---

## What exists today

**Phase 0 — foundation**

- Next.js 15 (App Router) + TypeScript + Tailwind
- PostgreSQL 16 + PostGIS 3.4 in Docker
- Full Prisma schema: the two-tier `Issue` ⇄ `Report` model, wards, departments, categories, routing rules, event log, merge log
- Spatial triggers keeping the `geography` columns in sync with `lat`/`lng`, plus GiST indexes
- Nashik seed: 31 wards across the 6 NMC ward committees, 5 departments, 8 categories, 155 routing rules, demo issues — including one pothole at CBS Chowk with **50 reports on a single ticket**

**Phase 1 — report submission**

- Phone OTP auth (rotating refresh tokens, cookies for web + bearer tokens for the future Android app)
- Photo pipeline: EXIF read → orientation fix → resize → strip metadata → 64-bit perceptual hash
- `POST /api/v1/reports` with ward resolution, department routing, SLA due date and severity scoring
- Report form with camera capture, geolocation (EXIF fallback when permission is denied), category picker
- My Reports, issue detail page with lifecycle timeline and every member report

**Phase 3 — duplicate detection**

- Candidate shortlist via PostGIS `ST_DWithin`, with a per-category radius widened by the reporter's GPS accuracy, plus sibling categories (pothole ⇄ damaged road)
- Five weighted signals: distance 0.50, photo pHash 0.20, category 0.15, text trigram 0.10, recency 0.05, renormalised when a signal is unavailable
- ≥ 0.85 auto-attaches · 0.55–0.85 asks the citizen · below that opens a new issue
- `POST /api/v1/reports/precheck` and the confirmation step in both clients
- 27 fixture tests in `tests/dedupe.ts`, no database required

**Android app** (`mobile/`) — Expo + React Native. Phone OTP, camera, GPS, the same duplicate-confirmation flow, and My Reports. See [mobile/README.md](./mobile/README.md).

**Not built yet:** the MapLibre map (Phase 2), the admin dashboard (Phase 4), analytics (Phase 5), and the app's offline queue. `/map` is a ranked list placeholder.

---

## Verifying

```bash
npx tsx tests/verify.ts
```

Runs without a database. 28 checks covering ward coverage (every Nashik landmark and 400 random city points resolve to exactly one ward, and Mumbai resolves to none), severity-score bounds, geo maths, and perceptual hashing (a re-encoded copy of a photo hashes 4 bits away; a different scene, 30).

---

## Project layout

```
prisma/
  schema.prisma        data model
  nashik.ts            NMC divisions, ward generation, categories, departments
  seed.ts              seeding
  sql/                 PostGIS triggers + GiST indexes
src/
  app/
    api/v1/            REST API — the Android app will use these same endpoints
    report/            submission flow
    issues/[publicId]/ issue detail + timeline
  server/
    auth/              OTP, JWT, sessions, password hashing
    images/            resize + EXIF + pHash
    issues/            issue creation, report attachment, severity
    geo.ts             ward resolution (PostGIS)
  lib/                 zod schemas, API helpers, pure geo maths
tests/verify.ts        logic checks, no database required
```

---

## Important caveat: ward boundaries

`prisma/nashik.ts` generates **approximate** ward polygons — a grid partition of the municipal bounding box assigned to the nearest of the six NMC division centres. They make point-in-polygon resolution work end to end, but they are not the legal boundaries.

Before any real use, replace `buildWards()` with official GeoJSON from the NMC / Maharashtra open-data portal, or from OSM `admin_level=9`. Everything downstream — ward statistics, routing rules, public ward scorecards — inherits the accuracy of this one file.

---

## Next step

Phase 2, the MapLibre view with server-side clustering. Then Phase 3, the duplicate-detection engine — the schema, the per-category dedupe radii, the pHash column and the `attachReportToIssue` path are all already in place waiting for it.
