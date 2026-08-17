/**
 * Pure geometry helpers — no database, no Prisma. Kept separate from
 * `src/server/geo.ts` so they can be unit-tested standalone.
 */

/** Great-circle distance in metres. */
export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Accuracy-weighted centroid. A report with 5 m accuracy should pull the master
 * pin far harder than one with 60 m accuracy, so the issue location converges on
 * the true position as reports accumulate.
 */
export function weightedCentroid(
  points: { lat: number; lng: number; accuracyM: number }[],
): { lat: number; lng: number } {
  if (points.length === 0) return { lat: 0, lng: 0 };

  let wSum = 0;
  let latSum = 0;
  let lngSum = 0;
  for (const p of points) {
    // Floor the accuracy so a bogus 0 m reading cannot dominate everything.
    const w = 1 / Math.max(5, p.accuracyM);
    wSum += w;
    latSum += p.lat * w;
    lngSum += p.lng * w;
  }
  return { lat: latSum / wSum, lng: lngSum / wSum };
}

/** Bounding box string "minLng,minLat,maxLng,maxLat" -> numbers. */
export function parseBbox(value: string | null) {
  if (!value) return null;
  const parts = value.split(",").map(Number);
  if (parts.length !== 4 || parts.some(Number.isNaN)) return null;
  const [minLng, minLat, maxLng, maxLat] = parts;
  return { minLng, minLat, maxLng, maxLat };
}

/** Metres to approximate degrees of latitude. Good enough for jitter and bbox padding. */
export function metresToDegLat(m: number) {
  return m / 111_320;
}
