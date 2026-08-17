/**
 * Duplicate-detection fixture tests.
 *
 *   npx tsx tests/dedupe.ts
 *
 * Runs against the pure scorer, so no database is needed. The fixtures encode
 * ground truth: which pairs are genuinely the same real-world problem and which
 * are distinct. Weight changes must keep precision high — a false merge means a
 * real pothole never gets fixed, which is worse than a duplicate ticket.
 */
import {
  scoreCandidate,
  decide,
  searchRadiusM,
  THRESHOLDS,
  WEIGHTS,
  PHASH,
  type ScoreInput,
} from "../src/server/dedupe/score";

let failures = 0;

function check(name: string, condition: boolean, detail?: string) {
  if (condition) console.log(`  PASS  ${name}`);
  else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function section(t: string) {
  console.log(`\n${t}`);
}

/** Radii from prisma/nashik.ts. */
const RADIUS = { pothole: 40, streetlight: 25, damaged_road: 120, garbage: 75 };

interface Fixture extends ScoreInput {
  name: string;
  expect: "auto" | "confirm" | "new";
}

const FIXTURES: Fixture[] = [
  // ---- clearly the same problem -------------------------------------------
  {
    name: "same pothole, same photo, 3 m apart, next day",
    expect: "auto",
    distanceM: 3,
    categoryRadiusM: RADIUS.pothole,
    accuracyM: 8,
    exactCategory: true,
    phashDistance: 2,
    textSimilarity: 0.7,
    ageDays: 1,
  },
  {
    name: "same pothole from another angle, 12 m apart, +/-10 m fix",
    expect: "auto",
    distanceM: 12,
    categoryRadiusM: RADIUS.pothole,
    accuracyM: 10,
    exactCategory: true,
    phashDistance: 8,
    textSimilarity: 0.5,
    ageDays: 2,
  },
  {
    name: "same overflowing bin, no photo, near-identical wording",
    expect: "auto",
    distanceM: 6,
    categoryRadiusM: RADIUS.garbage,
    accuracyM: 12,
    exactCategory: true,
    phashDistance: null,
    textSimilarity: 0.9,
    ageDays: 1,
  },
  {
    name: "same streetlight, poor GPS on one report",
    expect: "auto",
    distanceM: 9,
    categoryRadiusM: RADIUS.streetlight,
    accuracyM: 35,
    exactCategory: true,
    phashDistance: 5,
    textSimilarity: 0.6,
    ageDays: 3,
  },

  // ---- genuinely ambiguous, a human should decide -------------------------
  {
    name: "two potholes 28 m apart on the same road, similar photos",
    expect: "confirm",
    distanceM: 28,
    categoryRadiusM: RADIUS.pothole,
    accuracyM: 15,
    exactCategory: true,
    phashDistance: 11,
    textSimilarity: 0.4,
    ageDays: 5,
  },
  {
    name: "pothole reported near an existing damaged-road issue",
    expect: "confirm",
    distanceM: 45,
    categoryRadiusM: RADIUS.damaged_road,
    accuracyM: 20,
    exactCategory: false,
    phashDistance: null,
    textSimilarity: 0.35,
    ageDays: 8,
  },
  {
    name: "exact spot, but a 60-day-old issue with no photo or text to corroborate",
    expect: "confirm",
    distanceM: 10,
    categoryRadiusM: RADIUS.pothole,
    accuracyM: 10,
    exactCategory: true,
    phashDistance: null,
    textSimilarity: null,
    ageDays: 60,
  },

  // ---- clearly different problems -----------------------------------------
  {
    name: "two distinct streetlights 24 m apart, clearly different photos",
    expect: "new",
    distanceM: 24,
    categoryRadiusM: RADIUS.streetlight,
    accuracyM: 8,
    exactCategory: true,
    phashDistance: 29,
    textSimilarity: 0.1,
    ageDays: 4,
  },
  {
    name: "different pothole at the far edge of the radius",
    expect: "new",
    distanceM: 47,
    categoryRadiusM: RADIUS.pothole,
    accuracyM: 12,
    exactCategory: true,
    phashDistance: 31,
    textSimilarity: 0.05,
    ageDays: 20,
  },
  {
    name: "unrelated garbage report, stale issue, nothing in common",
    expect: "new",
    distanceM: 70,
    categoryRadiusM: RADIUS.garbage,
    accuracyM: 20,
    exactCategory: true,
    phashDistance: 34,
    textSimilarity: null,
    ageDays: 80,
  },
];

function run() {
  section("Scorer invariants");

  const total = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  check("weights sum to 1.0", Math.abs(total - 1) < 1e-9, `got ${total}`);
  check("auto threshold is above confirm", THRESHOLDS.auto > THRESHOLDS.confirm);

  const identical = scoreCandidate({
    distanceM: 0,
    categoryRadiusM: 40,
    accuracyM: 0,
    exactCategory: true,
    phashDistance: 0,
    textSimilarity: 1,
    ageDays: 0,
  });
  check("a perfect match scores 1.0", identical.score === 1, `got ${identical.score}`);

  const atEdge = scoreCandidate({
    distanceM: 40,
    categoryRadiusM: 40,
    accuracyM: 0,
    exactCategory: true,
    phashDistance: null,
    textSimilarity: null,
    ageDays: 0,
  });
  check("spatial signal reaches 0 at the radius edge", atEdge.spatial === 0);

  section("GPS noise floor");
  const withinNoise = scoreCandidate({
    distanceM: 10,
    categoryRadiusM: 40,
    accuracyM: 15,
    exactCategory: true,
    phashDistance: null,
    textSimilarity: null,
    ageDays: 0,
  });
  check("distance inside the accuracy budget is not penalised", withinNoise.spatial === 1);
  check("accuracy widens the radius", searchRadiusM(40, 30) === 70);
  check("widening is capped at 50 m", searchRadiusM(40, 500) === 90);
  check("a perfect fix does not widen", searchRadiusM(40, 0) === 40);

  section("Signal availability");
  const noPhoto = scoreCandidate({
    distanceM: 2,
    categoryRadiusM: 40,
    accuracyM: 5,
    exactCategory: true,
    phashDistance: null,
    textSimilarity: null,
    ageDays: 0,
  });
  check(
    "a report with no photo and no text can still auto-attach",
    decide(noPhoto) === "auto",
    `scored ${noPhoto.score}`,
  );
  check("unavailable signals are excluded, not zeroed", !noPhoto.usedSignals.includes("image"));

  const middleBand = scoreCandidate({
    distanceM: 5,
    categoryRadiusM: 40,
    accuracyM: 5,
    exactCategory: true,
    phashDistance: (PHASH.same + PHASH.different) / 2,
    textSimilarity: null,
    ageDays: 0,
  });
  check("a pHash in the middle band carries no information", middleBand.image === null);

  const mismatch = scoreCandidate({
    distanceM: 5,
    categoryRadiusM: 40,
    accuracyM: 5,
    exactCategory: true,
    phashDistance: PHASH.different + 5,
    textSimilarity: null,
    ageDays: 0,
  });
  check("a clearly different photo counts against the match", mismatch.image === 0);
  check(
    "photo mismatch pulls the score below a no-photo baseline",
    mismatch.score < noPhoto.score,
    `${mismatch.score} vs ${noPhoto.score}`,
  );

  section("Corroboration rule");
  const locationOnlyStale = scoreCandidate({
    distanceM: 0,
    categoryRadiusM: 40,
    accuracyM: 5,
    exactCategory: true,
    phashDistance: null,
    textSimilarity: null,
    ageDays: 90,
  });
  check(
    "proximity alone never silently merges into a stale issue",
    locationOnlyStale.score >= THRESHOLDS.auto && decide(locationOnlyStale) === "confirm",
    `scored ${locationOnlyStale.score}, decided ${decide(locationOnlyStale)}`,
  );

  section("Monotonicity");
  let monotonic = true;
  let previous = Infinity;
  for (let d = 0; d <= 40; d += 4) {
    const s = scoreCandidate({
      distanceM: d,
      categoryRadiusM: 40,
      accuracyM: 0,
      exactCategory: true,
      phashDistance: 4,
      textSimilarity: 0.5,
      ageDays: 2,
    }).score;
    if (s > previous) monotonic = false;
    previous = s;
  }
  check("score decreases monotonically with distance", monotonic);

  let ageMonotonic = true;
  previous = Infinity;
  for (let a = 0; a <= 90; a += 10) {
    const s = scoreCandidate({
      distanceM: 5,
      categoryRadiusM: 40,
      accuracyM: 0,
      exactCategory: true,
      phashDistance: 4,
      textSimilarity: 0.5,
      ageDays: a,
    }).score;
    if (s > previous) ageMonotonic = false;
    previous = s;
  }
  check("score decreases monotonically with issue age", ageMonotonic);

  section("Ground-truth fixtures");
  let correct = 0;
  for (const f of FIXTURES) {
    const breakdown = scoreCandidate(f);
    const got = decide(breakdown);
    const pass = got === f.expect;
    if (pass) correct++;
    check(`${f.name} [${f.expect}]`, pass, `scored ${breakdown.score}, decided "${got}"`);
  }

  section("Safety properties");
  console.log(`  ${correct}/${FIXTURES.length} fixtures classified correctly`);

  const falseMerges = FIXTURES.filter((f) => f.expect === "new" && decide(scoreCandidate(f)) === "auto");
  check(
    "no distinct problem is ever auto-merged",
    falseMerges.length === 0,
    falseMerges.map((f) => f.name).join("; "),
  );

  const missed = FIXTURES.filter((f) => f.expect === "auto" && decide(scoreCandidate(f)) === "new");
  check("no obvious duplicate is missed entirely", missed.length === 0, missed.map((f) => f.name).join("; "));

  const precision =
    FIXTURES.filter((f) => decide(scoreCandidate(f)) === "auto").length === 0
      ? 1
      : FIXTURES.filter((f) => f.expect === "auto" && decide(scoreCandidate(f)) === "auto").length /
        FIXTURES.filter((f) => decide(scoreCandidate(f)) === "auto").length;
  check(`auto-merge precision is 1.0 (got ${precision.toFixed(2)})`, precision === 1);

  console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) failed.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

run();
