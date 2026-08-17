import { prisma } from "@/server/db";

export { haversineM, weightedCentroid, parseBbox, metresToDegLat } from "@/lib/geo";

/** Resolve a coordinate to the ward whose boundary contains it, or null if outside the city. */
export async function resolveWardId(cityId: string, lat: number, lng: number): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Ward"
    WHERE "cityId" = ${cityId}
      AND boundary IS NOT NULL
      AND ST_Contains(boundary, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326))
    LIMIT 1
  `;
  return rows[0]?.id ?? null;
}
