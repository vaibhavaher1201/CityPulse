import Link from "next/link";
import { prisma } from "@/server/db";
import { CITY_CONFIG } from "@/lib/env";

export const dynamic = "force-dynamic";

async function getStats() {
  try {
    const [issues, reports, resolved, categories] = await Promise.all([
      prisma.issue.count(),
      prisma.report.count(),
      prisma.issue.count({ where: { status: "RESOLVED" } }),
      prisma.category.findMany({ orderBy: { name: "asc" }, take: 8 }),
    ]);
    return { issues, reports, resolved, categories, ready: true as const };
  } catch {
    return { issues: 0, reports: 0, resolved: 0, categories: [], ready: false as const };
  }
}

export default async function HomePage() {
  const stats = await getStats();

  if (!stats.ready) {
    return (
      <div className="card">
        <h1 className="text-xl font-semibold">Database not reachable</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Start Postgres and seed it, then reload this page:
        </p>
        <pre className="mt-4 overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">
{`copy .env.example .env
npm run setup`}
        </pre>
      </div>
    );
  }

  const dedupeSaved = stats.reports - stats.issues;

  return (
    <div className="space-y-10">
      <section className="text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Spot a problem in {CITY_CONFIG.name}? Report it in 20 seconds.
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-slate-600 dark:text-slate-400">
          Take a photo, confirm the location, pick a category. CityPulse groups every report of the same
          problem into one ticket and routes it to the department that owns it.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/report" className="btn-primary">
            Report a problem
          </Link>
          <Link href="/map" className="btn-secondary">
            See the city map
          </Link>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-4">
        <Stat label="Issues tracked" value={stats.issues} />
        <Stat label="Citizen reports" value={stats.reports} />
        <Stat label="Resolved" value={stats.resolved} />
        <Stat label="Duplicate tickets avoided" value={Math.max(0, dedupeSaved)} accent />
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">What you can report</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {stats.categories.map((c) => (
            <Link
              key={c.id}
              href={`/report?category=${c.slug}`}
              className="card transition hover:border-brand-400 hover:shadow"
            >
              <span
                className="mb-2 inline-block h-2.5 w-10 rounded-full"
                style={{ backgroundColor: c.colour }}
              />
              <div className="font-medium">{c.name}</div>
              <div className="hint mt-1">Target: {formatSla(c.defaultSlaHours)}</div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className="card">
      <div className={`text-3xl font-bold ${accent ? "text-brand-600" : ""}`}>{value.toLocaleString("en-IN")}</div>
      <div className="hint mt-1">{label}</div>
    </div>
  );
}

function formatSla(hours: number) {
  if (hours < 24) return `${hours} hours`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}
