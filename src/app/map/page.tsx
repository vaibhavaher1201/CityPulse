import Link from "next/link";
import { prisma } from "@/server/db";
import { SeverityBadge, StatusBadge } from "@/components/ui/StatusBadge";

export const dynamic = "force-dynamic";

/**
 * Placeholder until Phase 2 replaces this with the MapLibre view. It queries the
 * same data the map will, so the shape of the endpoint is already exercised.
 */
export default async function MapPage() {
  const issues = await prisma.issue.findMany({
    orderBy: [{ severityScore: "desc" }, { firstReportedAt: "desc" }],
    take: 50,
    include: {
      category: { select: { name: true, colour: true } },
      ward: { select: { name: true, division: true } },
    },
  });

  return (
    <div>
      <h1 className="text-2xl font-bold">City issues</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        The interactive MapLibre view with clustering and heatmaps arrives in Phase 2. For now, here are
        the {issues.length} highest-priority open issues.
      </p>

      <ul className="mt-6 space-y-3">
        {issues.map((issue) => (
          <li key={issue.id}>
            <Link href={`/issues/${issue.publicId}`} className="card block transition hover:border-brand-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-slate-500">{issue.publicId}</span>
                <StatusBadge status={issue.status} />
                <SeverityBadge severity={issue.severity} />
                <span
                  className="rounded-full px-2 py-0.5 text-xs font-medium"
                  style={{ backgroundColor: `${issue.category.colour}22`, color: issue.category.colour }}
                >
                  {issue.category.name}
                </span>
              </div>
              <div className="mt-1.5 font-medium">{issue.title}</div>
              <div className="hint mt-1">
                {issue.ward?.name ?? "Unassigned ward"} · {issue.reportCount}{" "}
                {issue.reportCount === 1 ? "report" : "reports"} · score {issue.severityScore}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
