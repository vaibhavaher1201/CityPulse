import { badRequest, ok, parseBody, unauthorized } from "@/lib/api";
import { precheckSchema } from "@/lib/schemas";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { findDuplicates } from "@/server/dedupe/candidates";
import { publicUrl } from "@/server/storage";

/**
 * "Has anyone already reported this?" — called before submitting, so the citizen
 * can be shown existing issues instead of creating a duplicate ticket.
 *
 * Read-only and side-effect free: the same call is made by the web form and by
 * the Android app.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized();

  const parsed = await parseBody(req, precheckSchema);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  const category = await prisma.category.findUnique({ where: { slug: input.categorySlug } });
  if (!category) return badRequest(`Unknown category "${input.categorySlug}".`);

  // Photo hashes come from the upload step, keyed by storage key so the client
  // cannot fabricate them.
  let phashes: bigint[] = [];
  if (input.photoKeys?.length) {
    const uploads = await prisma.pendingUpload.findMany({
      where: { storageKey: { in: input.photoKeys }, uploaderId: user.id },
      select: { phash: true },
    });
    phashes = uploads.map((u) => u.phash).filter((p): p is bigint => p != null);
  }

  const result = await findDuplicates({
    lat: input.lat,
    lng: input.lng,
    accuracyM: input.accuracyM,
    categorySlug: input.categorySlug,
    description: input.description,
    phashes,
  });

  return ok({
    decision: result.decision,
    radiusM: result.radiusM,
    candidates: result.candidates.map((c) => ({
      issueId: c.issueId,
      publicId: c.publicId,
      title: c.title,
      status: c.status,
      categoryName: c.categoryName,
      distanceM: c.distanceM,
      reportCount: c.reportCount,
      firstReportedAt: c.firstReportedAt,
      score: c.score,
      thumbUrl: c.thumbKey ? publicUrl(c.thumbKey) : null,
    })),
  });
}
