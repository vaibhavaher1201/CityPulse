import { DedupeMethod, Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { resolveWardId } from "@/server/geo";
import { weightedCentroid } from "@/lib/geo";
import { severityBucket, severityScore } from "./severity";

export const RATE_LIMITS = {
  perHour: 5,
  perDay: 20,
  perIssuePerUser: 3,
};

export class ReportError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export async function nextPublicId(tx: Prisma.TransactionClient): Promise<string> {
  const year = new Date().getFullYear();
  const key = `issue:${year}`;
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" (key, value) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET value = "Counter".value + 1
    RETURNING value
  `;
  return `CP-${year}-${String(rows[0].value).padStart(4, "0")}`;
}

export async function assertWithinRateLimit(userId: string) {
  const now = Date.now();
  const [lastHour, lastDay] = await Promise.all([
    prisma.report.count({ where: { reporterId: userId, createdAt: { gt: new Date(now - 3_600_000) } } }),
    prisma.report.count({ where: { reporterId: userId, createdAt: { gt: new Date(now - 86_400_000) } } }),
  ]);

  if (lastHour >= RATE_LIMITS.perHour) {
    throw new ReportError("rate_limit_hour", "You have reached the hourly reporting limit. Try again later.", 429);
  }
  if (lastDay >= RATE_LIMITS.perDay) {
    throw new ReportError("rate_limit_day", "You have reached the daily reporting limit.", 429);
  }
}

/** Resolve the routing rule for (category, ward), falling back to the category default. */
async function resolveDepartment(categoryId: string, wardId: string | null, fallback: string | null) {
  if (wardId) {
    const rule = await prisma.routingRule.findUnique({
      where: { categoryId_wardId: { categoryId, wardId } },
      select: { departmentId: true },
    });
    if (rule) return rule.departmentId;
  }
  return fallback;
}

interface AttachArgs {
  issueId: string;
  userId: string;
  lat: number;
  lng: number;
  accuracyM: number;
  categoryId: string;
  description?: string;
  photoKeys: string[];
  dedupeMethod: DedupeMethod;
  dedupeScore?: number;
  deviceInfo?: string;
}

/** Add a report to an existing issue: the "50 reports, 1 ticket" path. */
export async function attachReportToIssue(args: AttachArgs) {
  const existingByUser = await prisma.report.count({
    where: { issueId: args.issueId, reporterId: args.userId },
  });
  if (existingByUser >= RATE_LIMITS.perIssuePerUser) {
    throw new ReportError(
      "already_reported",
      "You have already reported this problem. It is on the list.",
      409,
    );
  }

  return prisma.$transaction(async (tx) => {
    const report = await tx.report.create({
      data: {
        issueId: args.issueId,
        reporterId: args.userId,
        lat: args.lat,
        lng: args.lng,
        accuracyM: args.accuracyM,
        categoryId: args.categoryId,
        description: args.description,
        dedupeMethod: args.dedupeMethod,
        dedupeScore: args.dedupeScore,
        deviceInfo: args.deviceInfo,
      },
    });

    await claimPhotos(tx, report.id, args.userId, args.photoKeys);

    // Recompute the master pin from every member report.
    const members = await tx.report.findMany({
      where: { issueId: args.issueId, isHidden: false },
      select: { lat: true, lng: true, accuracyM: true },
    });
    const centre = weightedCentroid(members);

    const issue = await tx.issue.findUniqueOrThrow({
      where: { id: args.issueId },
      include: { category: true },
    });

    const ageDays = (Date.now() - issue.firstReportedAt.getTime()) / 86_400_000;
    const score = severityScore({
      reportCount: members.length,
      categoryBaseWeight: issue.category.baseWeight,
      ageDays,
      slaDays: issue.category.defaultSlaHours / 24,
      upvotes: issue.upvoteCount,
    });

    const updated = await tx.issue.update({
      where: { id: args.issueId },
      data: {
        lat: centre.lat,
        lng: centre.lng,
        reportCount: members.length,
        severityScore: score,
        severity: severityBucket(score),
      },
    });

    await tx.issueEvent.create({
      data: {
        issueId: args.issueId,
        actorId: args.userId,
        type: "REPORT_ADDED",
        payload: {
          reportId: report.id,
          method: args.dedupeMethod,
          score: args.dedupeScore ?? null,
          reportCount: members.length,
        },
      },
    });

    return { report, issue: updated, wasDeduped: true };
  });
}

interface CreateArgs {
  cityId: string;
  userId: string;
  lat: number;
  lng: number;
  accuracyM: number;
  categoryId: string;
  description?: string;
  photoKeys: string[];
  deviceInfo?: string;
}

/** No matching issue: open a new master issue with this report as its first member. */
export async function createIssueWithReport(args: CreateArgs) {
  const category = await prisma.category.findUniqueOrThrow({ where: { id: args.categoryId } });
  const wardId = await resolveWardId(args.cityId, args.lat, args.lng);
  if (!wardId) {
    throw new ReportError(
      "outside_city",
      "That location is outside the municipal boundary, so we cannot route it to a department.",
      422,
    );
  }
  const departmentId = await resolveDepartment(category.id, wardId, category.defaultDepartmentId);

  const now = new Date();
  const title = buildTitle(category.name, args.description);
  const score = severityScore({
    reportCount: 1,
    categoryBaseWeight: category.baseWeight,
    ageDays: 0,
    slaDays: category.defaultSlaHours / 24,
    upvotes: 0,
  });

  return prisma.$transaction(async (tx) => {
    const publicId = await nextPublicId(tx);

    const issue = await tx.issue.create({
      data: {
        publicId,
        cityId: args.cityId,
        categoryId: category.id,
        wardId,
        departmentId,
        lat: args.lat,
        lng: args.lng,
        title,
        description: args.description,
        severityScore: score,
        severity: severityBucket(score),
        reportCount: 1,
        firstReportedAt: now,
        slaDueAt: new Date(now.getTime() + category.defaultSlaHours * 3_600_000),
      },
    });

    const report = await tx.report.create({
      data: {
        issueId: issue.id,
        reporterId: args.userId,
        lat: args.lat,
        lng: args.lng,
        accuracyM: args.accuracyM,
        categoryId: category.id,
        description: args.description,
        dedupeMethod: DedupeMethod.NONE,
        deviceInfo: args.deviceInfo,
      },
    });

    await claimPhotos(tx, report.id, args.userId, args.photoKeys);

    await tx.issueEvent.create({
      data: { issueId: issue.id, actorId: args.userId, type: "CREATED", payload: { reportId: report.id } },
    });

    return { report, issue, wasDeduped: false };
  });
}

/**
 * Move uploaded photos onto the report. Only the uploader's own unclaimed uploads
 * are eligible, so a storage key guessed from another user's report is rejected.
 */
async function claimPhotos(
  tx: Prisma.TransactionClient,
  reportId: string,
  userId: string,
  keys: string[],
) {
  if (keys.length === 0) return;

  const uploads = await tx.pendingUpload.findMany({
    where: { storageKey: { in: keys }, uploaderId: userId, claimedAt: null },
  });

  if (uploads.length !== keys.length) {
    throw new ReportError("unknown_photo", "One of the uploaded photos could not be found. Upload it again.");
  }

  await tx.photo.createMany({
    data: uploads.map((u) => ({
      reportId,
      storageKey: u.storageKey,
      thumbKey: u.thumbKey,
      width: u.width,
      height: u.height,
      bytes: u.bytes,
      phash: u.phash,
      takenAt: u.takenAt,
      exifLat: u.exifLat,
      exifLng: u.exifLng,
    })),
  });

  await tx.pendingUpload.updateMany({
    where: { id: { in: uploads.map((u) => u.id) } },
    data: { claimedAt: new Date() },
  });
}

function buildTitle(categoryName: string, description?: string) {
  const cleaned = description?.trim().replace(/\s+/g, " ");
  if (!cleaned) return categoryName;
  const firstSentence = cleaned.split(/(?<=[.!?])\s/)[0];
  const snippet = firstSentence.length > 90 ? `${firstSentence.slice(0, 87)}...` : firstSentence;
  return snippet.length < 12 ? `${categoryName} — ${snippet}` : snippet;
}
