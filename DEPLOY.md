# Deploying CityPulse

Goal: your phone works anywhere, with the laptop switched off.

Three free services, roughly 45–60 minutes the first time.

| Piece | Service | Why not the laptop |
|---|---|---|
| Web app + API | **Vercel** | Needs a public address that is always up |
| Postgres + PostGIS | **Neon** | Docker on your laptop is unreachable from outside |
| Photo storage | **Cloudflare R2** | Vercel's filesystem is wiped between requests |

That last one catches people out. Uploads currently land in `./storage`, which works locally but silently loses every photo on a serverless host — files written during one request are gone by the next.

---

## 1. Database — Neon

1. Sign up at [neon.tech](https://neon.tech) and create a project. Pick a region near you (`ap-southeast-1` Singapore is closest to India).
2. Open the **SQL Editor** and run:

   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   CREATE EXTENSION IF NOT EXISTS pg_trgm;
   ```

3. Go to **Connection Details** and copy **two** strings. The toggle is usually labelled "Pooled connection":

   - **Pooled** — host contains `-pooler`
   - **Direct** — host has no `-pooler`

Both are needed, for different reasons. Serverless functions open a fresh connection on every invocation and would exhaust Postgres without a pooler; but Prisma Migrate issues statements PgBouncer can't handle in transaction mode, so migrations must bypass it.

4. Back on your PC, double-click **`deploy-db.bat`** and paste both strings. It creates the tables, spatial indexes and Nashik seed data.

---

## 2. Photo storage — Cloudflare R2

1. Sign up at [cloudflare.com](https://cloudflare.com), open **R2**, create a bucket called `citypulse-photos`.
2. **Settings → Public access → R2.dev subdomain → Allow.** Copy the public URL (`https://pub-xxxx.r2.dev`).
3. **Manage R2 API Tokens → Create token**, with Object Read & Write. Copy the Access Key ID, Secret Access Key, and the endpoint `https://<account-id>.r2.cloudflarestorage.com`.

R2 has no egress fees, which matters here — every report carries photos, and bandwidth is what would otherwise cost money.

---

## 3. Web app — Vercel

1. Push the project to GitHub. In the project folder:

   ```
   git init
   git add .
   git commit -m "CityPulse"
   git branch -M main
   git remote add origin https://github.com/<you>/citypulse.git
   git push -u origin main
   ```

   `.gitignore` already excludes `node_modules`, `.env` and `storage/`, so no secrets are pushed.

2. At [vercel.com](https://vercel.com), **Add New → Project**, import the repo. Leave the build settings alone — the `build` script already runs `prisma generate`.

3. Add these under **Environment Variables** before deploying:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** string |
   | `DIRECT_DATABASE_URL` | Neon **direct** string |
   | `JWT_SECRET` | any 64-character random string |
   | `OTP_DEV_MODE` | `true` |
   | `STORAGE_DRIVER` | `s3` |
   | `S3_BUCKET` | `citypulse-photos` |
   | `S3_REGION` | `auto` |
   | `S3_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
   | `S3_ACCESS_KEY_ID` | from the R2 token |
   | `S3_SECRET_ACCESS_KEY` | from the R2 token |
   | `S3_PUBLIC_BASE_URL` | `https://pub-xxxx.r2.dev` |
   | `NEXT_PUBLIC_CITY_NAME` | `Nashik` |
   | `NEXT_PUBLIC_CITY_LAT` | `19.9975` |
   | `NEXT_PUBLIC_CITY_LNG` | `73.7898` |

4. Deploy. You get something like `https://citypulse-xyz.vercel.app`. Open it — the Nashik seed data should be there.

> **`OTP_DEV_MODE=true` prints login codes to the server log instead of sending SMS.** Fine for a demo where you control the phone. Before real users, wire up an SMS provider in `src/server/auth/otp.ts` and set it to `false` — otherwise anyone can sign in as anyone by reading the Vercel logs.

---

## 4. Point the app at it

No rebuild needed. In the app:

**Home → Change server address → type your Vercel URL → Test connection → Save.**

"Connected — 8 categories found" means it worked. The address is remembered across restarts.

To bake it into a future APK instead, set `extra.apiUrl` in `mobile/app.json` and rebuild.

---

## Cost

Everything above is free tier, and this project sits well inside it:

- **Neon** — 0.5 GB storage, auto-suspends when idle
- **Vercel** — 100 GB bandwidth/month for hobby projects
- **Cloudflare R2** — 10 GB storage, 1M writes/month, no egress fees

The realistic first limit is Neon's storage, and only after tens of thousands of reports. Photos live in R2, not the database, which is what keeps it small.

---

## Troubleshooting

**"Can't reach database server"** — the pooled and direct strings are the wrong way round, or `?sslmode=require` was dropped when pasting.

**Photos upload but don't display** — `S3_PUBLIC_BASE_URL` is missing or the bucket's public access is still off. Check a photo URL directly in a browser.

**"Too many connections"** — `DATABASE_URL` is the direct string. It must be the pooled one.

**Login codes never arrive** — expected. With `OTP_DEV_MODE=true` the code is in the Vercel deployment logs under Functions, not sent by SMS.

**Build fails on `prisma generate`** — usually a missing `DATABASE_URL` at build time. Prisma reads it even when just generating the client.
