import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { publicUrl } from "@/server/storage";
import { SeverityBadge, StatusBadge } from "@/components/ui/StatusBadge";

export const dynamic = "force-dynamic";

export default async function IssuePage({
  params,
  searchParams,
}: {
  params: Promise<{ publicId: string }>;
  searchParams: Promise<{ submitted?: string }>;
}) {
  const { publicId } = await params;
  const { submitted } = await searchParams;

  const issue = await prisma.issue.findUnique({
    where: { publicId },
    include: {
      category: true,
      ward: true,
      department: true,
      reports: {
        where: { isHidden: false },
        orderBy: { createdAt: "asc" },
        include: { photos: true, reporter: { select: { name: true, phone: true } } },
      },
      events: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!issue) notFound();

  const photos = issue.reports.flatMap((r) => r.photos);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {submitted && (
        <div className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
          Thank you — your report was recorded as <strong>{issue.publicId}</strong>
          {issue.reportCount > 1 && ` and added to ${issue.reportCount - 1} existing report(s) of the same problem`}
          . {issue.department?.name} has been notified.
        </div>
      )}

      <header>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-slate-500">{issue.publicId}</span>
          <StatusBadge status={issue.status} />
          <SeverityBadge severity={issue.severity} />
          <span
            className="rounded-full px-2.5 py-1 text-xs font-medium"
            style={{ backgroundColor: `${issue.category.colour}22`, color: issue.category.colour }}
          >
            {issue.category.name}
          </span>
        </div>
        <h1 className="mt-2 text-2xl font-bold">{issue.title}</h1>
        <p className="hint mt-1">
          {issue.ward?.name}
          {issue.department && ` · Assigned to ${issue.department.name}`}
          {" · First reported "}
          {issue.firstReportedAt.toLocaleDateString("en-IN", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="card">
          <div className="text-3xl font-bold text-brand-600">{issue.reportCount}</div>
          <div className="hint mt-1">
            {issue.reportCount === 1 ? "citizen report" : "citizen reports, one ticket"}
          </div>
        </div>
        <div className="card">
          <div className="text-3xl font-bold">{issue.severityScore}</div>
          <div className="hint mt-1">Severity score / 100</div>
        </div>
        <div className="card">
          <div className="text-3xl font-bold">{formatDue(issue.slaDueAt, issue.resolvedAt)}</div>
          <div className="hint mt-1">{issue.resolvedAt ? "Time to resolve" : "SLA target"}</div>
        </div>
      </section>

      {photos.length > 0 && (
        <section>
          <h2 className="mb-3 font-semibold">Photos ({photos.length})</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {photos.slice(0, 12).map((p) => (
              <a key={p.id} href={publicUrl(p.storageKey)} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={publicUrl(p.thumbKey ?? p.storageKey)}
                  alt=""
                  className="aspect-square w-full rounded-lg object-cover"
                />
              </a>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 font-semibold">Timeline</h2>
        <ol className="space-y-3 border-l-2 border-slate-200 pl-5 dark:border-slate-800">
          {issue.events.map((e) => (
            <li key={e.id} className="relative">
              <span className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full bg-brand-500" />
              <div className="text-sm font-medium">{describeEvent(e.type)}</div>
              <div className="hint">
                {e.createdAt.toLocaleString("en-IN", {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
              {e.note && <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">{e.note}</div>}
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">All reports ({issue.reports.length})</h2>
        <ul className="space-y-2">
          {issue.reports.map((r, i) => (
            <li key={r.id} className="card py-3">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {r.reporter?.name ?? maskPhone(r.reporter?.phone)} · report #{i + 1}
                  </div>
                  {r.description && (
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{r.description}</p>
                  )}
                  <div className="hint mt-1 font-mono">
                    {r.lat.toFixed(5)}, {r.lng.toFixed(5)} ±{Math.round(r.accuracyM)}m
                    {r.dedupeScore != null && ` · matched at ${(r.dedupeScore * 100).toFixed(0)}%`}
                  </div>
                </div>
                <div className="hint shrink-0">
                  {r.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <Link href="/map" className="btn-secondary">
        Back to the map
      </Link>
    </div>
  );
}

function describeEvent(type: string) {
  const map: Record<string, string> = {
    CREATED: "Issue created from the first report",
    REPORT_ADDED: "Another citizen reported the same problem",
    STATUS_CHANGED: "Status updated",
    ASSIGNED: "Assigned to a department",
    MERGED: "Merged with a duplicate issue",
    SPLIT: "Split into a separate issue",
    COMMENTED: "Comment added",
    SLA_BREACHED: "SLA target missed",
    REOPENED: "Issue reopened",
  };
  return map[type] ?? type;
}

function maskPhone(phone?: string | null) {
  if (!phone) return "A citizen";
  return `${phone.slice(0, 3)}xxxxx${phone.slice(-3)}`;
}

function formatDue(slaDueAt: Date | null, resolvedAt: Date | null) {
  if (resolvedAt) return "Done";
  if (!slaDueAt) return "—";
  const hours = Math.round((slaDueAt.getTime() - Date.now()) / 3_600_000);
  if (hours < 0) return "Overdue";
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}
