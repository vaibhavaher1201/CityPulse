/**
 * Report photo pipeline.
 *
 * Order matters: read EXIF GPS *before* stripping metadata. The coordinates are
 * useful (a fallback when browser geolocation is denied, and a cross-check
 * against a spoofed submission), but the photo served publicly must not carry
 * the reporter's location or device fingerprint.
 */
import sharp from "sharp";
import exifr from "exifr";
import { computePhash } from "./phash";
import { generateKey, putObject } from "@/server/storage";

const MAX_EDGE = 1600;
const THUMB_EDGE = 400;
const JPEG_QUALITY = 82;

export interface ProcessedPhoto {
  storageKey: string;
  thumbKey: string;
  width: number;
  height: number;
  bytes: number;
  phash: bigint;
  takenAt: Date | null;
  exifLat: number | null;
  exifLng: number | null;
}

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  // 1. EXIF first, on the original bytes.
  let takenAt: Date | null = null;
  let exifLat: number | null = null;
  let exifLng: number | null = null;
  try {
    const exif = await exifr.parse(input, { gps: true, pick: ["DateTimeOriginal", "latitude", "longitude"] });
    if (exif?.DateTimeOriginal instanceof Date) takenAt = exif.DateTimeOriginal;
    if (typeof exif?.latitude === "number") exifLat = exif.latitude;
    if (typeof exif?.longitude === "number") exifLng = exif.longitude;
  } catch {
    // Photos from many Android browsers carry no EXIF at all. Not an error.
  }

  // 2. Normalise: honour the orientation tag, downscale, re-encode as JPEG.
  //    sharp drops all metadata by default, which is exactly what we want here.
  const pipeline = sharp(input).rotate().resize(MAX_EDGE, MAX_EDGE, {
    fit: "inside",
    withoutEnlargement: true,
  });

  const { data: full, info } = await pipeline
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });

  const thumb = await sharp(full)
    .resize(THUMB_EDGE, THUMB_EDGE, { fit: "cover" })
    .jpeg({ quality: 72 })
    .toBuffer();

  // 3. Hash the normalised image, so two uploads of the same photo at different
  //    resolutions produce the same hash.
  const phash = await computePhash(full);

  const storageKey = generateKey("reports", "jpg");
  const thumbKey = generateKey("thumbs", "jpg");
  await putObject(storageKey, full);
  await putObject(thumbKey, thumb);

  return {
    storageKey,
    thumbKey,
    width: info.width,
    height: info.height,
    bytes: info.size,
    phash,
    takenAt,
    exifLat,
    exifLng,
  };
}
