# CityPulse — Web Platform Build Plan

**Crowd-powered city problem mapping.** Citizens report civic issues with a photo + GPS; the city sees a live map, ward statistics, and one master issue per real-world problem instead of fifty duplicate tickets.

This document plans the **web platform first**. The API is designed from day one to be the same API the Android app will consume later — the Android app is a client, not a second backend.

---

## 1. Decisions locked in

| Area | Choice | Why |
|---|---|---|
| Framework | Next.js 15 (App Router), TypeScript | One codebase for citizen portal, admin dashboard, and the REST API. Server Components keep map data fetching cheap. |
| Database | PostgreSQL 16 + **PostGIS** | Geo-distance queries (`ST_DWithin`) are the core of duplicate detection. Doing this in app code does not scale. |
| ORM | Prisma | Good TS types. PostGIS geometry handled via raw SQL for the few geo queries + `Unsupported` column type. |
| Hosting | Neon or Supabase (Postgres w/ PostGIS) + Vercel | Both support PostGIS. Neon branches are useful for testing migrations. |
| Maps | **MapLibre GL JS** + OpenStreetMap tiles | Free, no API key, no billing surprises. Native clustering + heatmap layers. Correct fit for a civic project. |
| Image storage | S3-compatible (Supabase Storage / Cloudflare R2) | Never store images in Postgres. Store keys, serve via CDN. |
| Auth | Citizens = phone OTP; Staff = email + password | Two roles from day one. OTP keeps citizen friction low while blocking bulk spam. |
| Background jobs | Inngest or a Postgres-backed queue (pg-boss) | Image processing, perceptual hashing, SLA breach checks, notification fan-out. |

**Non-goals for v1:** payments, multi-city tenancy, public API for third parties, ML-based image classification. Design so they can be added; don't build them.

---

## 2. System architecture

```
┌───────────────┐     ┌────────────────┐
│ Citizen Web   │     │ Android App    │   (Phase 6+, same API)
│ (Next.js)     │     │ (Kotlin)       │
└───────┬───────┘     └────────┬───────┘
        │                      │
        └──────────┬───────────┘
                   ▼
        ┌──────────────────────────┐
        │  Next.js Route Handlers  │  /api/v1/*  — REST + Zod validation
        │  + Server Actions        │
        └──────────┬───────────────┘
                   │
     ┌─────────────┼──────────────┬────────────────┐
     ▼             ▼              ▼                ▼
┌─────────┐  ┌───────────┐  ┌───────────┐   ┌────────────┐
│Postgres │  │ Object    │  │ Job queue │   │ Notify     │
│+PostGIS │  │ storage   │  │ (pg-boss) │   │ (SMS/email)│
└─────────┘  └───────────┘  └───────────┘   └────────────┘
```

**Admin dashboard** is the same Next.js app under `/admin`, gated by middleware on role.

### Repo layout

```
citypulse/
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/            # includes raw SQL for PostGIS ext + GiST indexes
│  └─ seed.ts                # wards, departments, categories, demo reports
├─ src/
│  ├─ app/
│  │  ├─ (public)/           # landing, map, issue detail, report form
│  │  ├─ (citizen)/          # my reports, profile
│  │  ├─ admin/              # dashboard, queue, issue detail, wards, analytics
│  │  └─ api/v1/             # REST handlers — shared with Android
│  ├─ components/
│  │  ├─ map/                # MapLibre wrapper, cluster layer, heatmap layer
│  │  ├─ report/             # camera/upload, geolocate, category picker
│  │  └─ ui/                 # shadcn/ui primitives
│  ├─ server/
│  │  ├─ dedupe/             # ★ duplicate detection engine
│  │  ├─ routing/            # category+ward → department assignment
│  │  ├─ sla/                # due dates, breach detection
│  │  ├─ storage/            # presigned uploads, image pipeline
│  │  └─ auth/
│  └─ lib/                   # zod schemas, geo helpers, constants
└─ tests/
```

---

## 3. Data model

### Core entities

**`User`** — `id, phone?, email?, name, role (CITIZEN|STAFF|DEPT_HEAD|ADMIN), departmentId?, wardId?, trustScore, isBlocked, createdAt`

**`Ward`** — `id, cityId, name, number, boundary (geometry Polygon, 4326), population?`
A report's ward is derived by `ST_Contains(ward.boundary, report.location)` — never typed by the user.

**`Department`** — `id, cityId, name, contactEmail, contactPhone`

**`Category`** — `id, slug, name, icon, defaultDepartmentId, defaultSlaHours`
Seed: `pothole, garbage, streetlight, water_leakage, traffic, damaged_road, illegal_dumping, public_infrastructure`.
A table, not an enum — cities add categories without a migration.

### The two-tier report model (this is the important part)

**`Issue`** (master) — the real-world problem.

```
id, publicId ("CP-2026-0042")
categoryId, wardId, departmentId
location        geography(Point,4326)   -- weighted centroid of its reports
address         text                    -- reverse-geocoded
title, description
status          OPEN | ACKNOWLEDGED | ASSIGNED | IN_PROGRESS | RESOLVED | REJECTED | REOPENED
severity        LOW | MEDIUM | HIGH | CRITICAL
severityScore   int      -- computed, see §5
reportCount     int      -- denormalised
firstReportedAt, acknowledgedAt, assignedAt, resolvedAt, slaDueAt
assignedToId, resolutionNote, resolutionPhotoKey
```

**`Report`** (one citizen submission) — always attached to exactly one Issue.

```
id, issueId, reporterId
location    geography(Point,4326)   -- the raw GPS of THIS submission
accuracyM   float                   -- GPS accuracy from the device
description, categoryId (as reported)
photos      Photo[]
dedupeMethod  AUTO | USER_CONFIRMED | MANUAL_MERGE | NONE
dedupeScore   float
createdAt, deviceInfo
```

> **50 reports → 1 issue.** Every submission creates a `Report`. The dedupe engine decides whether it joins an existing `Issue` or spawns a new one. Nothing is ever thrown away — the 50 reports remain individually visible, and `Issue.reportCount = 50` drives severity and priority.

**Supporting tables**

- `Photo` — `id, reportId, storageKey, width, height, phash (bigint), takenAt, exifLat?, exifLng?`
- `IssueEvent` — append-only audit log: `issueId, actorId, type (CREATED|REPORT_ADDED|STATUS_CHANGED|ASSIGNED|MERGED|SPLIT|COMMENTED|SLA_BREACHED), payload jsonb, createdAt`. The complaint lifecycle timeline renders directly from this.
- `Upvote` — `issueId, userId` unique. For citizens who agree but have no new photo.
- `Notification` — `userId, issueId, channel, template, sentAt, readAt`
- `MergeLog` — `sourceIssueId, targetIssueId, actorId, reason, reversible payload`. Makes un-merge possible.

### Indexes (non-negotiable for performance)

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE INDEX issue_location_gix  ON "Issue"  USING GIST (location);
CREATE INDEX report_location_gix ON "Report" USING GIST (location);
CREATE INDEX ward_boundary_gix   ON "Ward"   USING GIST (boundary);
CREATE INDEX issue_open_lookup   ON "Issue" (category_id, status, first_reported_at DESC);
```

The dedupe query hits `issue_location_gix` + `issue_open_lookup` on every single submission — get these right in the first migration.

---

## 4. Duplicate detection engine (the signature feature)

Runs **synchronously** on submit, before the report is persisted, so the citizen sees "3 others reported this" immediately.

### Step 1 — Candidate shortlist (cheap, indexed)

```sql
SELECT id, location, first_reported_at, report_count
FROM "Issue"
WHERE category_id = $1
  AND status NOT IN ('RESOLVED','REJECTED')
  AND first_reported_at > now() - interval '90 days'
  AND ST_DWithin(location, ST_MakePoint($lng,$lat)::geography, $radius)
ORDER BY location <-> ST_MakePoint($lng,$lat)::geography
LIMIT 10;
```

`$radius` is **category-dependent**, because problems have different physical footprints:

| Category | Radius |
|---|---|
| streetlight | 25 m |
| pothole | 40 m |
| water_leakage | 60 m |
| garbage / illegal_dumping | 75 m |
| damaged_road | 120 m (linear feature) |
| traffic | 150 m |

Widen the radius by the reporter's GPS `accuracyM` (capped at +50 m) — a report with 40 m accuracy shouldn't fail to match because of device error.

### Step 2 — Score each candidate (0–1)

| Signal | Weight | Method |
|---|---|---|
| Spatial proximity | **0.50** | `1 - (distance / radius)`, clamped at 0 |
| Category match | **0.15** | Exact = 1.0; sibling category (pothole↔damaged_road) = 0.6 |
| Image similarity | **0.20** | Min Hamming distance between the new photo's 64-bit **pHash** and the issue's photo hashes. `1 - (hamming/64)`, scored only if ≤ 12. In Postgres: `bit_count(a # b)` on `bigint` (PG14+) |
| Text similarity | **0.10** | Postgres `pg_trgm` similarity on description, or trigram cosine |
| Temporal decay | **0.05** | `exp(-age_days / 30)` — a fresh issue is more likely the same one |

### Step 3 — Act on the score

- **≥ 0.85 → auto-attach.** Report joins the issue. Response: `"Added to existing issue CP-2026-0042 — 12 people have reported this."`
- **0.55 – 0.85 → ask the citizen.** Show the top 3 candidate issues with thumbnail, distance, and report count: *"Is this the same problem?"* → attach (`USER_CONFIRMED`) or *"No, it's different"* → new issue. **This human-in-the-loop step is what makes the feature trustworthy** — it turns the ambiguous band into training data instead of wrong merges.
- **< 0.55 → new Issue.**

### Step 4 — On attach

1. Recompute `Issue.location` as an **accuracy-weighted centroid** of member reports (weight `1/accuracyM`), so the master pin converges on the true location as reports accumulate.
2. `reportCount++`, recompute `severityScore`, possibly bump `severity`.
3. Write an `IssueEvent(REPORT_ADDED)`.
4. Notify prior reporters ("2 more people reported your issue") — batched, max once per day per issue.

### Safeguards

- **Rate limits:** 5 reports/hour and 20/day per user; 3 reports per user per issue.
- **Same-user re-report** within the radius auto-attaches without prompting.
- **Admin merge/split** in the dashboard for whatever the algorithm gets wrong. Every merge writes a reversible `MergeLog`, so un-merge is one click.
- **Offline metric to track:** false-merge rate (issues later split) and false-split rate (issues later merged). Tune weights against these numbers, not intuition.

### Testing it

Seed a fixture set of ~200 synthetic reports with known ground-truth groupings (same pothole photographed from 5 angles at 10–60 m spread, plus genuinely distinct nearby potholes). Assert precision ≥ 0.95 and recall ≥ 0.80 on auto-attach. Run in CI — this is the one piece of logic where a silent regression is expensive.

---

## 5. Derived logic

**Severity score** (0–100, recomputed on every new report and nightly):

```
score = 30·min(1, log₂(1 + reportCount) / 6)   // crowd signal, saturates ~63 reports
      + categoryBaseWeight (0–25)               // water_leakage > garbage
      + 20·min(1, ageDays / slaDays)            // ageing pressure
      + locationSensitivityBonus (0–15)         // near school/hospital/main road
      + 10·min(1, upvotes / 20)
```

Each term is individually capped so the total cannot exceed 100 — the log term in particular must saturate, or a viral issue with 50 reports blows past the ceiling on the crowd signal alone.

Buckets: `<25 LOW · 25–50 MEDIUM · 50–75 HIGH · >75 CRITICAL`. Store the score so sorting is cheap; store the bucket so filtering is cheap.

**Department assignment:** `(category, ward)` → department via a `RoutingRule` table, falling back to `Category.defaultDepartmentId`. Auto-assign on issue creation; staff can reassign with a required reason (logged).

**SLA:** `slaDueAt = firstReportedAt + Category.defaultSlaHours` (adjust by severity: CRITICAL ×0.5). A scheduled job flags breaches, writes `IssueEvent(SLA_BREACHED)`, and escalates to the department head.

**Resolution time:** `resolvedAt - firstReportedAt`. Report the **median**, not the mean — a few stale tickets will wreck a mean and mislead the city.

---

## 6. API surface (`/api/v1`) — shared with Android

```
POST   /auth/otp/request           { phone }
POST   /auth/otp/verify            { phone, code } → { accessToken, refreshToken }
POST   /auth/staff/login           { email, password }
POST   /auth/refresh

POST   /uploads/presign            { contentType } → { uploadUrl, key }
POST   /reports/precheck           { lat, lng, categoryId, accuracyM, phash? }
                                   → { candidates: [{issue, score, distanceM}] }   ← dedupe preview
POST   /reports                    { lat, lng, accuracyM, categoryId, description,
                                     photoKeys[], attachToIssueId? }
                                   → { report, issue, wasDeduped, reportCount }
GET    /reports/mine

GET    /issues                     ?bbox=&category=&status=&severity=&ward=&since=&page=
GET    /issues/geojson             ?bbox=&zoom=   → clustered GeoJSON for the map
GET    /issues/heatmap             ?bbox=&category=&since=  → weighted points
GET    /issues/:publicId           → issue + reports + photos + timeline
POST   /issues/:id/upvote

GET    /stats/wards                → per-ward counts, open/resolved, median resolution
GET    /stats/overview             → citywide KPIs, trend series
GET    /stats/departments          → load + performance per department

# staff only
PATCH  /admin/issues/:id/status    { status, note, resolutionPhotoKey? }
PATCH  /admin/issues/:id/assign    { userId | departmentId, reason }
POST   /admin/issues/merge         { sourceIds[], targetId, reason }
POST   /admin/issues/:id/split     { reportIds[] }
GET    /admin/queue                ?department=&sla=breaching&sort=severity
```

Conventions: JWT bearer, Zod validation on every input, cursor pagination, RFC 7807 problem+json errors, versioned path so the Android app never breaks on a web deploy.

**Map performance:** `/issues/geojson` must server-side cluster (PostGIS `ST_ClusterDBSCAN` or a grid snap by zoom level). Note `ST_ClusterDBSCAN` takes **geometry**, not geography — cast, or cluster in a metric projection. Never ship 20,000 raw points to the browser and cluster client-side; that is the single most common way these dashboards die.

---

## 7. Screens

**Public / citizen**

1. **Landing** — live counters, "Report a problem" CTA, recently resolved.
2. **Report form** — photo (camera on mobile web) → auto-GPS with draggable pin correction → category → description → **dedupe prompt if score is in the ambiguous band** → submit → issue confirmation with public ID.
3. **City map** — MapLibre, clustered pins coloured by category, filter rail (category / status / severity / date), heatmap toggle, ward boundary overlay, click → issue drawer.
4. **Issue detail** — photo gallery, map, status timeline from `IssueEvent`, all N reports listed, upvote, "I have this problem too".
5. **My reports** — status of everything you've submitted.
6. **Ward page** — public scorecard per ward: open issues, median resolution time, top categories.

**Admin**

7. **Dashboard** — KPI tiles, new-vs-resolved trend, SLA breach count, top wards, department load.
8. **Issue queue** — dense table, bulk status change, SLA colouring, saved filters.
9. **Issue workspace** — full detail + assign, status, internal notes, **merge/split UI**, resolution photo.
10. **Analytics** — heatmap by category, resolution-time distribution, ward comparison, department leaderboard, CSV export.
11. **Config** — wards (GeoJSON upload), departments, categories, routing rules, SLA, staff accounts.

---

## 8. Build roadmap

### Phase 0 — Foundation (2–3 days)
Next.js + TS + Tailwind + shadcn/ui scaffold. Postgres with PostGIS running in Docker. Prisma schema + first migration including the extension and GiST indexes. Seed script: one city, ~10 wards with real GeoJSON boundaries, departments, 8 categories. CI: typecheck, lint, test.
**Done when:** `pnpm db:seed` produces a queryable city and `ST_Contains` correctly resolves a lat/lng to a ward.

### Phase 1 — Report submission (4–5 days)
Phone OTP auth. Presigned uploads + image pipeline (resize, strip EXIF GPS after reading it, compute pHash). Report form with geolocation. `POST /reports` creating Issue + Report — **no dedupe yet**, every report makes an issue. My Reports page.
**Done when:** a phone browser can photograph a pothole on the street and it appears in the database with correct coordinates and ward.

### Phase 2 — The map (3–4 days)
MapLibre component. `/issues/geojson` with server-side clustering. Filters, issue drawer, issue detail page with timeline. Ward boundary layer.
**Done when:** 5,000 seeded issues render and pan smoothly at every zoom level.

### Phase 3 — Duplicate detection (4–5 days) ★
`server/dedupe`: candidate query, scoring, thresholds. `/reports/precheck`. The "is this the same problem?" UI. Weighted-centroid recomputation. Fixture-based precision/recall test suite in CI.
**Done when:** 50 seeded reports of one pothole collapse to one issue with `reportCount = 50`, and two genuinely distinct potholes 30 m apart stay separate.

### Phase 4 — Admin & lifecycle (5–6 days)
Staff auth + role middleware. Queue, issue workspace, status transitions with validation, assignment + routing rules, SLA jobs and escalation, merge/split with reversible logs, notifications to reporters.
**Done when:** a staff member can take an issue from OPEN to RESOLVED with a resolution photo, and every reporter is notified.

### Phase 5 — Analytics (3–4 days)
Ward statistics, department performance, resolution-time distribution, heatmap endpoint + layer, CSV export, public ward scorecards.
**Done when:** the dashboard answers "which ward is worst, for what, and who is slow to fix it" in one screen.

### Phase 6 — Harden & ship (3–4 days)
Rate limiting, spam/abuse handling, moderation queue, image content check, accessibility pass, Lighthouse ≥ 90, error tracking (Sentry), API docs (OpenAPI), staging + production deploy.

**~5–6 weeks solo at a steady pace.** Phases 1–3 are the spine; if time is short, ship 0–3 plus a minimal admin list and cut Phase 5 to two charts.

### Android handoff
After Phase 3 the API is stable enough to start Android. The app is a thin client over the same `/api/v1`: OTP login, camera + GPS capture, precheck, submit, my-reports, push notifications. Offline queue (Room + WorkManager) is the one thing the web can't do and the app should — draft reports captured with no signal, synced later. Freeze and version the API contract before Android work begins.

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| **Over-merging** — distinct problems collapsed into one, so a real pothole never gets fixed | Conservative auto-threshold (0.85), human confirmation band, one-click un-merge, track false-merge rate |
| **GPS drift**, especially in dense urban areas | Store `accuracyM`, widen radius by it, let the user drag the pin, weight the centroid by accuracy |
| **Spam / brigading** to inflate a ward's numbers | Phone verification, rate limits, per-user-per-issue cap, trust score, moderation queue |
| **Map slowness** at city scale | Server-side clustering, bbox + zoom filtering, GiST indexes, cache geojson responses ~60 s |
| **No city buy-in** — issues pile up unresolved and citizens stop reporting | Public ward scorecards create accountability pressure; design the admin queue to be genuinely faster than their current process |
| **Photo privacy** — faces, license plates, home interiors | Strip EXIF GPS after reading it, moderation queue before public display, easy report-this-photo flow |
| PostGIS on managed hosts | Available on both Neon and Supabase via `CREATE EXTENSION postgis` — verify the installed version supports `ST_ClusterDBSCAN` (2.3+) before Phase 0 ends |

---

## 10. First five things to do

1. Confirm PostGIS is available on your chosen host.
2. Source real ward boundary GeoJSON for your target city (municipal open-data portal or OSM `admin_level=9/10`).
3. `create-next-app` + Docker Postgres/PostGIS, commit the Prisma schema from §3.
4. Write the seed script with 10 wards, 8 categories, 4 departments.
5. Build the dedupe fixture set **before** writing the dedupe engine — knowing what "correct" looks like first is what keeps the scoring weights honest.
