import type { IssueStatus, Severity } from "@prisma/client";

const STATUS_STYLES: Record<IssueStatus, string> = {
  OPEN: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  ACKNOWLEDGED: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  ASSIGNED: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
  IN_PROGRESS: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  RESOLVED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  REJECTED: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  REOPENED: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-300",
};

const STATUS_LABELS: Record<IssueStatus, string> = {
  OPEN: "Open",
  ACKNOWLEDGED: "Acknowledged",
  ASSIGNED: "Assigned",
  IN_PROGRESS: "In progress",
  RESOLVED: "Resolved",
  REJECTED: "Rejected",
  REOPENED: "Reopened",
};

export function StatusBadge({ status }: { status: IssueStatus }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_STYLES[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

const SEVERITY_STYLES: Record<Severity, string> = {
  LOW: "bg-severity-low/15 text-severity-low",
  MEDIUM: "bg-severity-medium/15 text-yellow-700 dark:text-severity-medium",
  HIGH: "bg-severity-high/15 text-severity-high",
  CRITICAL: "bg-severity-critical/15 text-severity-critical",
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${SEVERITY_STYLES[severity]}`}>
      {severity.charAt(0) + severity.slice(1).toLowerCase()}
    </span>
  );
}
