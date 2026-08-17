import { DedupeMethod } from "@prisma/client";
import { badRequest, ok, parseBody, problem, serverError, unauthorized } from "@/lib/api";
import { createReportSchema } from "@/lib/schemas";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { findDuplicates } from "@/server/dedupe/candidates";
import { publicUrl } from "@/server/storage";
import {
  ReportError,
  assertWithinRateLimit,
  attachReportToIssue,
  createIssueWithReport,
} from "@/server/issues/create";

export async function POST(req: Request) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized("Sign in to report a problem.");

  const parsed = await parseBody(req, createReportSchema);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  const category = await prisma.category.findUnique({ where: { slug: input.categorySlug } });
  if (!category) return badRequest(`Unknown category "${input.categorySlug}".`);

  const city = await prisma.city.findFirst({ orderBy: { createdAt: "asc" } });
  if (!city) return serverError("No city is configured. Run `npm run db:seed`.");

  try {
    await assertWithinRateLimit(user.id);

    let result;

    if (input.attachToIssueId) {
      // The citizen was shown candidates and confirmed one of them.
      result = await attachToExisting(input.attachToIssueId, user.id, category.id, input, DedupeMethod.USER_CONFIRMED);
    } else if (input.forceNew) {
      // The citizen was shown candidates and said "no, this is different".
      result = await createIssueWithReport({
        cityId: city.id,
        userId: user.id,
        lat: input.lat,
        lng: input.lng,
        accuracyM: input.accuracyM,
        categoryId: category.id,
        description: input.description,
        photoKeys: input.photoKeys,
        deviceInfo: input.deviceInfo,
      });
    } else {
      // No explicit choice: score candidates and act on the result. A client
      // that skips the precheck call still gets deduplicated.
      const phashes = await trustedPhashes(user.id, input.photoKeys);
      const dedupe = await findDuplicates({
        lat: input.lat,
        lng: input.lng,
        accuracyM: input.accuracyM,
        categorySlug: category.slug,
        description: input.description,
        phashes,
      });

      if (dedupe.decision === "auto" && dedupe.best) {
        result = await attachToExisting(
          dedupe.best.issueId,
          user.id,
          category.id,
          input,
          DedupeMethod.AUTO,
          dedupe.best.score,
        );
      } else if (dedupe.decision === "confirm" && dedupe.best) {
        // Ambiguous. Do not guess — hand the candidates back and let the citizen
        // decide, then they resubmit with attachToIssueId or forceNew.
        return ok(
          {
            needsConfirmation: true,
            candidates: dedupe.candidates.map((c) => ({
              issueId: c.issueId,
              publicId: c.publicId,
              title: c.title,
              categoryName: c.categoryName,
              distanceM: c.distanceM,
              reportCount: c.reportCount,
              score: c.score,
              thumbUrl: c.thumbKey ? publicUrl(c.thumbKey) : null,
            })),
          },
          200,
        );
      } else {
        result = await createIssueWithReport({
          cityId: city.id,
          userId: user.id,
          lat: input.lat,
          lng: input.lng,
          accuracyM: input.accuracyM,
          categoryId: category.id,
          description: input.description,
          photoKeys: input.photoKeys,
          deviceInfo: input.deviceInfo,
        });
      }
    }

    return ok(
      {
        report: { id: result.report.id, createdAt: result.report.createdAt },
        issue: {
          id: result.issue.id,
          publicId: result.issue.publicId,
          title: result.issue.title,
          status: result.issue.status,
          severity: result.issue.severity,
          reportCount: result.issue.reportCount,
          lat: result.issue.lat,
          lng: result.issue.lng,
        },
        wasDeduped: result.wasDeduped,
      },
      201,
    );
  } catch (err) {
    if (err instanceof ReportError) {
      return problem(err.status, "Report rejected", err.message, { code: err.code });
    }
    console.error("report creation failed", err);
    return serverError("Could not save that report.");
  }
}

async function attachToExisting(
  issueId: string,
  userId: string,
  categoryId: string,
  input: { lat: number; lng: number; accuracyM: number; description?: string; photoKeys: string[]; deviceInfo?: string },
  method: DedupeMethod,
  score?: number,
) {
  const issue = await prisma.issue.findUnique({ where: { id: issueId }, select: { id: true, status: true } });
  if (!issue) throw new ReportError("unknown_issue", "That issue no longer exists.", 404);
  if (issue.status === "RESOLVED" || issue.status === "REJECTED") {
    throw new ReportError(
      "issue_closed",
      "That issue is already closed. Submit this as a new report so it gets reopened.",
      409,
    );
  }

  return attachReportToIssue({
    issueId,
    userId,
    categoryId,
    dedupeMethod: method,
    dedupeScore: score,
    ...input,
  });
}

/**
 * pHashes are read from the upload records rather than taken from the request,
 * so a client cannot influence matching by sending fabricated hashes.
 */
async function trustedPhashes(userId: string, photoKeys: string[]): Promise<bigint[]> {
  if (photoKeys.length === 0) return [];
  const uploads = await prisma.pendingUpload.findMany({
    where: { storageKey: { in: photoKeys }, uploaderId: userId },
    select: { phash: true },
  });
  return uploads.map((u) => u.phash).filter((p): p is bigint => p != null);
}

/** The citizen's own submissions. */
export async function GET(req: Request) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const reports = await prisma.report.findMany({
    where: { reporterId: user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      category: { select: { slug: true, name: true, icon: true, colour: true } },
      photos: { select: { thumbKey: true }, take: 1 },
      issue: {
        select: {
          id: true,
          publicId: true,
          title: true,
          status: true,
          severity: true,
          reportCount: true,
          resolvedAt: true,
          slaDueAt: true,
          ward: { select: { name: true, division: true } },
          department: { select: { name: true } },
        },
      },
    },
  });

  return ok({ reports });
}
