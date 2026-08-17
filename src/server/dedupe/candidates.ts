/**
 * Candidate shortlisting: the PostGIS half of duplicate detection.
 *
 * Runs on every submission, so it must stay indexed. The query below is served
 * by issue_location_gix (GiST) plus Issue_categoryId_status_firstReportedAt_idx.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { hammingDistance } from "@/server/images/phash";
import { decide, scoreCandidate, searchRadiusM, type DedupeDecision, type ScoreBreakdown } from "./score";

/** Issues older than this are unlikely to be the problem being reported now. */
const LOOKBACK_DAYS = 90;
const MAX_CANDIDATES = 10;

export interface DedupeQuery {
  lat: number;
  lng: number;
  accuracyM: number;
  categorySlug: string;
  /** Perceptual hashes of the photos the citizen just uploaded. */
  phashes?: bigint[];
  description?: string;
}

export interface Candidate {
  issueId: string;
  publicId: string;
  title: string;
  status: string;
  lat: number;
  lng: number;
  distanceM: number;
  reportCount: number;
  firstReportedAt: Date;
  categoryName: string;
  thumbKey: string | null;
  score: number;
  breakdown: ScoreBreakdown;
}

export interface DedupeResult {
  decision: DedupeDecision;
  radiusM: number;
  candidates: Candidate[];
  best: Candidate | null;
}

interface RawRow {
  id: string;
  publicId: string;
  title: string;
  status: string;
  lat: number;
  lng: number;
  categoryId: string;
  firstReportedAt: Date;
  reportCount: number;
  distance_m: number;
  text_sim: number | null;
}

export async function findDuplicates(query: DedupeQuery): Promise<DedupeResult> {
  const category = await prisma.category.findUnique({ where: { slug: query.categorySlug } });
  if (!category) return { decision: "new", radiusM: 0, candidates: [], best: null };

  const radiusM = searchRadiusM(category.dedupeRadiusM, query.accuracyM);

  // Siblings widen the net: a "pothole" report may well be the same problem as
  // an existing "damaged road" issue on the same stretch.
  const siblings = await prisma.category.findMany({
    where: { slug: { in: category.siblingSlugs } },
    select: { id: true, name: true },
  });
  const categoryIds = [category.id, ...siblings.map((s) => s.id)];
  const categoryNames = new Map<string, string>([
    [category.id, category.name],
    ...siblings.map((s) => [s.id, s.name] as [string, string]),
  ]);

  const text = query.description?.trim() ?? "";
  const cutoff = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000);

  const rows = await prisma.$queryRaw<RawRow[]>`
    WITH probe AS (
      SELECT ST_SetSRID(ST_MakePoint(${query.lng}::double precision, ${query.lat}::double precision), 4326)::geography AS g
    )
    SELECT
      i.id,
      i."publicId",
      i.title,
      i.status::text                AS status,
      i.lat,
      i.lng,
      i."categoryId",
      i."firstReportedAt",
      i."reportCount",
      ST_Distance(i.location, probe.g) AS distance_m,
      CASE WHEN ${text} = '' THEN NULL
           ELSE similarity(i.title || ' ' || COALESCE(i.description, ''), ${text})
      END                            AS text_sim
    FROM "Issue" i, probe
    WHERE i."categoryId" IN (${Prisma.join(categoryIds)})
      AND i.status NOT IN ('RESOLVED', 'REJECTED')
      AND i."mergedIntoId" IS NULL
      AND i."firstReportedAt" > ${cutoff}
      AND i.location IS NOT NULL
      AND ST_DWithin(i.location, probe.g, ${radiusM}::double precision)
    ORDER BY i.location <-> probe.g
    LIMIT ${MAX_CANDIDATES}
  `;

  if (rows.length === 0) {
    return { decision: "new", radiusM, candidates: [], best: null };
  }

  const issueIds = rows.map((r) => r.id);
  const [photos, thumbs] = await Promise.all([
    query.phashes?.length
      ? prisma.photo.findMany({
          where: { report: { issueId: { in: issueIds } }, phash: { not: null } },
          select: { phash: true, report: { select: { issueId: true } } },
        })
      : Promise.resolve([]),
    prisma.photo.findMany({
      where: { report: { issueId: { in: issueIds } } },
      select: { thumbKey: true, storageKey: true, report: { select: { issueId: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  // Smallest Hamming distance between any submitted photo and any photo already
  // attached to each candidate issue.
  const bestPhash = new Map<string, number>();
  for (const p of photos) {
    if (p.phash == null) continue;
    for (const incoming of query.phashes ?? []) {
      const d = hammingDistance(incoming, p.phash);
      const issueId = p.report.issueId;
      const current = bestPhash.get(issueId);
      if (current == null || d < current) bestPhash.set(issueId, d);
    }
  }

  const thumbByIssue = new Map<string, string>();
  for (const t of thumbs) {
    if (!thumbByIssue.has(t.report.issueId)) {
      thumbByIssue.set(t.report.issueId, t.thumbKey ?? t.storageKey);
    }
  }

  const now = Date.now();
  const candidates: Candidate[] = rows
    .map((row) => {
      const breakdown = scoreCandidate({
        distanceM: row.distance_m,
        categoryRadiusM: category.dedupeRadiusM,
        accuracyM: query.accuracyM,
        exactCategory: row.categoryId === category.id,
        phashDistance: bestPhash.get(row.id) ?? null,
        textSimilarity: row.text_sim,
        ageDays: (now - new Date(row.firstReportedAt).getTime()) / 86_400_000,
      });

      return {
        issueId: row.id,
        publicId: row.publicId,
        title: row.title,
        status: row.status,
        lat: row.lat,
        lng: row.lng,
        distanceM: Math.round(row.distance_m),
        reportCount: row.reportCount,
        firstReportedAt: row.firstReportedAt,
        categoryName: categoryNames.get(row.categoryId) ?? category.name,
        thumbKey: thumbByIssue.get(row.id) ?? null,
        score: breakdown.score,
        breakdown,
      };
    })
    .sort((a, b) => b.score - a.score);

  const best = candidates[0] ?? null;
  return { decision: decide(best?.breakdown ?? null), radiusM, candidates, best };
}
