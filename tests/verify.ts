/**
 * Phase 0/1 verification. Runs without a database or a generated Prisma client,
 * so it can be executed before `npm run setup`:
 *
 *   npx tsx tests/verify.ts
 *
 * Checks the pure logic that the rest of the system depends on: ward coverage,
 * severity bounds, perceptual hashing, and the geo helpers.
 */
import { buildWards, DIVISIONS, LANDMARKS, CITY_BBOX, CATEGORIES } from "../prisma/nashik";
import { severityScore, severityBucket } from "../src/server/issues/severity";
import { haversineM, weightedCentroid } from "../src/lib/geo";
import { computePhash, hammingDistance } from "../src/server/images/phash";
import sharp from "sharp";

let failures = 0;

function check(name: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

/** Ray-casting point-in-polygon, mirroring what ST_Contains will do in Postgres. */
function pointInRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function wardsContaining(lat: number, lng: number, wards: ReturnType<typeof buildWards>) {
  return wards.filter((w) => w.polygons.some((poly) => pointInRing(lng, lat, poly[0])));
}

async function main() {
  // ------------------------------------------------------------------ wards
  section("Ward partition (Nashik)");
  const wards = buildWards();
  const expectedWards = DIVISIONS.reduce((s, d) => s + d.wards, 0);

  check(`built ${expectedWards} wards`, wards.length === expectedWards, `got ${wards.length}`);
  check(
    "ward numbers are 1..N with no gaps",
    wards.every((w, i) => w.number === i + 1),
  );
  check(
    "every division has at least one ward",
    DIVISIONS.every((d) => wards.some((w) => w.division === d.name)),
  );
  check(
    "every ward has at least one polygon",
    wards.every((w) => w.polygons.length > 0),
  );
  check(
    "every ring is closed",
    wards.every((w) =>
      w.polygons.every((poly) => {
        const ring = poly[0];
        const [fx, fy] = ring[0];
        const [lx, ly] = ring[ring.length - 1];
        return fx === lx && fy === ly;
      }),
    ),
  );

  // The critical property: any city coordinate resolves to exactly one ward.
  let unresolved = 0;
  let ambiguous = 0;
  for (const place of LANDMARKS) {
    const hits = wardsContaining(place.lat, place.lng, wards);
    if (hits.length === 0) {
      unresolved++;
      console.log(`        ${place.name} resolved to NO ward`);
    } else if (hits.length > 1) {
      ambiguous++;
      console.log(`        ${place.name} resolved to ${hits.length} wards`);
    }
  }
  check(`all ${LANDMARKS.length} landmarks resolve to a ward`, unresolved === 0);
  check("no landmark falls in two wards", ambiguous === 0);

  // Random sweep across the bbox interior.
  let sweepMisses = 0;
  let sweepDupes = 0;
  for (let i = 0; i < 400; i++) {
    const lat = CITY_BBOX.minLat + Math.random() * (CITY_BBOX.maxLat - CITY_BBOX.minLat);
    const lng = CITY_BBOX.minLng + Math.random() * (CITY_BBOX.maxLng - CITY_BBOX.minLng);
    const hits = wardsContaining(lat, lng, wards);
    if (hits.length === 0) sweepMisses++;
    if (hits.length > 1) sweepDupes++;
  }
  check("400 random city points all land in a ward", sweepMisses === 0, `${sweepMisses} missed`);
  check("no random point lands in two wards", sweepDupes === 0, `${sweepDupes} overlapped`);

  // A point well outside the city must NOT resolve — that is what makes the
  // "outside city limits" rejection in report creation work.
  const mumbai = wardsContaining(19.076, 72.8777, wards);
  check("Mumbai does not resolve to a Nashik ward", mumbai.length === 0);

  // ------------------------------------------------------------------ categories
  section("Category configuration");
  check("8 categories defined", CATEGORIES.length === 8, `got ${CATEGORIES.length}`);
  check(
    "every baseWeight is within the 0-25 severity budget",
    CATEGORIES.every((c) => c.baseWeight >= 0 && c.baseWeight <= 25),
  );
  check(
    "dedupe radii are sane (10-200 m)",
    CATEGORIES.every((c) => c.dedupeRadiusM >= 10 && c.dedupeRadiusM <= 200),
  );
  const slugs = new Set(CATEGORIES.map((c) => c.slug));
  check(
    "sibling slugs all reference real categories",
    CATEGORIES.every((c) => c.siblingSlugs.every((s) => slugs.has(s))),
  );
  const siblingsOf = (slug: string): readonly string[] =>
    CATEGORIES.find((o) => o.slug === slug)!.siblingSlugs;
  check(
    "sibling relationships are symmetric",
    CATEGORIES.every((c) => c.siblingSlugs.every((s) => siblingsOf(s).includes(c.slug))),
  );

  // ------------------------------------------------------------------ severity
  section("Severity scoring");
  const maxScore = severityScore({
    reportCount: 100_000,
    categoryBaseWeight: 25,
    ageDays: 9999,
    slaDays: 1,
    upvotes: 10_000,
    locationSensitivityBonus: 15,
  });
  check("worst case does not exceed 100", maxScore <= 100, `got ${maxScore}`);

  const minScore = severityScore({
    reportCount: 1,
    categoryBaseWeight: 0,
    ageDays: 0,
    slaDays: 3,
    upvotes: 0,
  });
  check("best case is >= 0", minScore >= 0, `got ${minScore}`);

  const fifty = severityScore({
    reportCount: 50,
    categoryBaseWeight: 15,
    ageDays: 6,
    slaDays: 3,
    upvotes: 0,
  });
  check("the 50-report pothole is HIGH or CRITICAL", ["HIGH", "CRITICAL"].includes(severityBucket(fifty)), `score ${fifty}`);

  const one = severityScore({ reportCount: 1, categoryBaseWeight: 15, ageDays: 0, slaDays: 3, upvotes: 0 });
  check("more reports strictly raise the score", fifty > one, `${one} -> ${fifty}`);
  check("buckets map correctly", severityBucket(10) === "LOW" && severityBucket(30) === "MEDIUM" && severityBucket(60) === "HIGH" && severityBucket(90) === "CRITICAL");

  // ------------------------------------------------------------------ geo helpers
  section("Geo helpers");
  const d = haversineM(19.9975, 73.7898, 19.9975, 73.7908);
  check("haversine: 0.001 deg lng at Nashik is ~105 m", Math.abs(d - 105) < 8, `got ${d.toFixed(1)} m`);
  check("haversine: identical points are 0", haversineM(20, 73, 20, 73) === 0);

  // A precise reading should dominate a vague one.
  const centre = weightedCentroid([
    { lat: 20.0, lng: 73.8, accuracyM: 5 },
    { lat: 20.001, lng: 73.801, accuracyM: 100 },
  ]);
  check(
    "weighted centroid favours the accurate reading",
    Math.abs(centre.lat - 20.0) < Math.abs(centre.lat - 20.001),
    `lat ${centre.lat.toFixed(6)}`,
  );

  // ------------------------------------------------------------------ pHash
  section("Perceptual hashing");
  const base = await sharp({
    create: { width: 300, height: 300, channels: 3, background: { r: 90, g: 90, b: 90 } },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 120, height: 90, channels: 3, background: { r: 20, g: 20, b: 20 } },
        })
          .png()
          .toBuffer(),
        top: 120,
        left: 70,
      },
    ])
    .jpeg()
    .toBuffer();

  // Same photo, re-encoded at a different size and quality — as an upload pipeline would.
  const rescaled = await sharp(base).resize(220, 220).jpeg({ quality: 60 }).toBuffer();

  // A clearly different scene.
  const other = await sharp({
    create: { width: 300, height: 300, channels: 3, background: { r: 240, g: 240, b: 240 } },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 200, height: 40, channels: 3, background: { r: 10, g: 10, b: 10 } },
        })
          .png()
          .toBuffer(),
        top: 20,
        left: 10,
      },
    ])
    .jpeg()
    .toBuffer();

  const hA = await computePhash(base);
  const hB = await computePhash(rescaled);
  const hC = await computePhash(other);

  const same = hammingDistance(hA, hB);
  const diff = hammingDistance(hA, hC);

  check("hash is a signed 64-bit value", hA === BigInt.asIntN(64, hA));
  check(`re-encoded copy hashes within 12 bits (got ${same})`, same <= 12);
  check(`different scene hashes far away (got ${diff})`, diff > same);
  check("identical input gives distance 0", hammingDistance(hA, hA) === 0);

  // ------------------------------------------------------------------
  console.log(
    failures === 0
      ? "\nAll checks passed.\n"
      : `\n${failures} check(s) failed.\n`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
