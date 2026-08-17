/**
 * Deliberately free of any `@prisma/client` import so the scoring rules can be
 * unit-tested without a database or a generated client. The string union below
 * is structurally identical to Prisma's `Severity` enum, so values returned here
 * are assignable wherever the Prisma type is expected.
 */
export type SeverityLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface SeverityInput {
  reportCount: number;
  categoryBaseWeight: number; // 0-25
  ageDays: number;
  slaDays: number;
  upvotes: number;
  locationSensitivityBonus?: number; // 0-15, e.g. near a school or hospital
}

/**
 * 0-100. Every term is capped individually so the total cannot exceed 100 — the
 * crowd term in particular has to saturate, or an issue with 50 reports would
 * blow past the ceiling on that signal alone.
 */
export function severityScore(input: SeverityInput): number {
  const crowd = 30 * Math.min(1, Math.log2(1 + Math.max(0, input.reportCount)) / 6);
  const category = Math.min(25, Math.max(0, input.categoryBaseWeight));
  const ageing = 20 * Math.min(1, input.slaDays > 0 ? input.ageDays / input.slaDays : 0);
  const sensitivity = Math.min(15, Math.max(0, input.locationSensitivityBonus ?? 0));
  const support = 10 * Math.min(1, input.upvotes / 20);

  return Math.round(crowd + category + ageing + sensitivity + support);
}

export function severityBucket(score: number): SeverityLevel {
  if (score > 75) return "CRITICAL";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MEDIUM";
  return "LOW";
}
