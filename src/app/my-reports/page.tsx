import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { publicUrl } from "@/server/storage";
import { SeverityBadge, StatusBadge } from "@/components/ui/StatusBadge";

export const dynamic = "force-dynamic";

export default async function MyReportsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin?next=/my-reports");

  const reports = await prisma.report.findMany({
    where: { reporterId: user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      category: { select: { name: true, colour: true } },
      photos: { select: { thumbKey: true }, take: 1 },
      issue: {
        select: {
          publicId: true,
          title: true,
          status: true,
          severity: true,
          reportCount: true,
          ward: { select: { name: true } },
          department: { select: { name: true } },
        },
      },
    },
  });

  return (
    <div>
      <h1 className="text-2xl font-bold">My reports</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        {reports.length === 0
          ? "You have not reported anything yet."
          : `${reports.length} report${reports.length === 1 ? "" : "s"} submitted.`}
      </p>

      {reports.length === 0 ? (
        <div className="card mt-6 text-center">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Seen a pothole, an overflowing bin, a dead street light?
          </p>
          <Link href="/report" className="btn-primary mt-4">
            Report your first problem
          </Link>
        </div>
      ) : (
        <ul className="mt-6 space-y-3">
          {reports.map((r) => (
            <li key={r.id}>
              <Link
                href={`/issues/${r.issue.publicId}`}
                className="card flex gap-4 transition hover:border-brand-400"
              >
                {r.photos[0]?.thumbKey ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={publicUrl(r.photos[0].thumbKey)}
                    alt=""
                    className="h-20 w-20 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div
                    className="h-20 w-20 shrink-0 rounded-lg"
                    style={{ backgroundColor: `${r.category.colour}22` }}
                  />
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-slate-500">{r.issue.publicId}</span>
                    <StatusBadge status={r.issue.status} />
                    <SeverityBadge severity={r.issue.severity} />
                  </div>
                  <div className="mt-1 truncate font-medium">{r.issue.title}</div>
                  <div className="hint mt-1">
                    {r.category.name}
                    {r.issue.ward && ` · ${r.issue.ward.name}`}
                    {r.issue.department && ` · ${r.issue.department.name}`}
                  </div>
                  {r.issue.reportCount > 1 && (
                    <div className="mt-1 text-xs font-medium text-brand-600">
                      {r.issue.reportCount} people reported this
                    </div>
                  )}
                </div>

                <div className="hint shrink-0 text-right">
                  {r.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
