import { badRequest, ok, serverError, unauthorized } from "@/lib/api";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { ACCEPTED_TYPES, MAX_UPLOAD_BYTES, processPhoto } from "@/server/images/pipeline";
import { publicUrl } from "@/server/storage";

/**
 * Direct multipart upload. Returns a storage key that the caller then passes to
 * POST /api/v1/reports. Kept separate from report creation so the photo can be
 * processed and hashed while the citizen is still typing a description — and so
 * the dedupe precheck can use the pHash before the report exists.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser(req);
  if (!user) return unauthorized("Sign in before uploading a photo.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest("Expected a multipart/form-data body.");
  }

  const file = form.get("file");
  if (!(file instanceof File)) return badRequest("No file supplied under the `file` field.");
  if (file.size > MAX_UPLOAD_BYTES) {
    return badRequest(`Photo is too large. Maximum ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`);
  }
  if (file.type && !ACCEPTED_TYPES.includes(file.type)) {
    return badRequest(`Unsupported image type "${file.type}".`);
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const processed = await processPhoto(buffer);

    // Park the derived metadata so report creation neither re-decodes the image
    // nor trusts client-supplied values.
    await prisma.pendingUpload.create({
      data: {
        uploaderId: user.id,
        storageKey: processed.storageKey,
        thumbKey: processed.thumbKey,
        width: processed.width,
        height: processed.height,
        bytes: processed.bytes,
        phash: processed.phash,
        takenAt: processed.takenAt,
        exifLat: processed.exifLat,
        exifLng: processed.exifLng,
      },
    });

    return ok({
      key: processed.storageKey,
      thumbKey: processed.thumbKey,
      url: publicUrl(processed.storageKey),
      thumbUrl: publicUrl(processed.thumbKey),
      width: processed.width,
      height: processed.height,
      // String, because JSON has no 64-bit integer.
      phash: processed.phash.toString(),
      exif: {
        takenAt: processed.takenAt,
        lat: processed.exifLat,
        lng: processed.exifLng,
      },
    });
  } catch (err) {
    console.error("photo processing failed", err);
    return serverError("Could not process that image.");
  }
}
