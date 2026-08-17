/**
 * Duplicate-detection scoring.
 *
 * Deliberately pure — no database, no Prisma — so the weights can be tuned
 * against a fixture set in CI. `findCandidates` in ./candidates.ts does the
 * PostGIS work and hands plain objects to this file.
 *
 * The output is 0..1, where 1 means "certainly the same real-world problem".
 */

export const THRESHOLDS = {
  /** At or above: attach silently, tell the citizen it was added. */
  auto: 0.85,
  /** At or above: show the candidate and ask "is this the same problem?" */
  confirm: 0.55,
} as const;

/** Weights sum to 1.0 when every signal is available. */
export const WEIGHTS = {
  spatial: 0.5,
  category: 0.15,
  image: 0.2,
  text: 0.1,
  temporal: 0.05,
} as const;

/**
 * Perceptual-hash bands.
 *
 * Below `phashSame` the photos are near-identical: positive evidence.
 * Above `phashDifferent` they show different scenes: negative evidence.
 * In between, a hash distance genuinely tells us nothing either way, so the
 * signal is dropped rather than guessed at.
 */
export const PHASH = {
  same: 12,
  different: 24,
} as const;

/** GPS error is capped at this much when widening radii and noise floors. */
export const MAX_ACCURACY_ALLOWANCE_M = 50;

/** Auto-merge needs corroboration newer than this when there is no photo or text match. */
export const RECENT_DAYS = 14;

export interface ScoreInput {
  distanceM: number;
  /** The category's own footprint, before any accuracy widening. */
  categoryRadiusM: number;
  /** Device-reported GPS accuracy of the incoming report, in metres. */
  accuracyM: number;
  /** true = identical category, false = a declared sibling (pothole <-> damaged_road). */
  exactCategory: boolean;
  /** Smallest Hamming distance to any photo on the candidate issue, if both sides have photos. */
  phashDistance?: number | null;
  /** 0..1 trigram similarity between the descriptions, if both sides have text. */
  textSimilarity?: number | null;
  ageDays: number;
}

export interface ScoreBreakdown {
  score: number;
  spatial: number;
  category: number;
  image: number | null;
  text: number | null;
  temporal: number;
  radiusM: number;
  ageDays: number;
  /** Which signals actually contributed — the rest were unavailable. */
  usedSignals: string[];
}

export function scoreCandidate(input: ScoreInput): ScoreBreakdown {
  const allowance = Math.min(Math.max(0, input.accuracyM), MAX_ACCURACY_ALLOWANCE_M);
  const radiusM = input.categoryRadiusM + allowance;

  // Distance inside the GPS error budget is not evidence of anything. Two
  // readings 12 m apart from phones reporting +/-10 m are, as far as we can
  // tell, the same spot — so subtract the noise floor before scaling.
  const effectiveDistance = Math.max(0, input.distanceM - allowance);
  const spatial = clamp01(1 - effectiveDistance / Math.max(1, radiusM));

  const category = input.exactCategory ? 1 : 0.6;
  const temporal = Math.exp(-Math.max(0, input.ageDays) / 30);

  const image = imageSignal(input.phashDistance);
  const text =
    input.textSimilarity == null || input.textSimilarity <= 0 ? null : clamp01(input.textSimilarity);

  // Missing signals are dropped and the remaining weights renormalised, rather
  // than scored as zero. Scoring an absent photo as 0 would cap a photo-less
  // report below the auto threshold and quietly disable deduplication for
  // anyone who reports without a picture.
  const parts: { name: string; weight: number; value: number }[] = [
    { name: "spatial", weight: WEIGHTS.spatial, value: spatial },
    { name: "category", weight: WEIGHTS.category, value: category },
    { name: "temporal", weight: WEIGHTS.temporal, value: temporal },
  ];
  if (image !== null) parts.push({ name: "image", weight: WEIGHTS.image, value: image });
  if (text !== null) parts.push({ name: "text", weight: WEIGHTS.text, value: text });

  const totalWeight = parts.reduce((s, p) => s + p.weight, 0);
  const weighted = parts.reduce((s, p) => s + p.weight * p.value, 0);

  return {
    score: round3(totalWeight === 0 ? 0 : weighted / totalWeight),
    spatial: round3(spatial),
    category,
    image: image === null ? null : round3(image),
    text: text === null ? null : round3(text),
    temporal: round3(temporal),
    radiusM,
    ageDays: input.ageDays,
    usedSignals: parts.map((p) => p.name),
  };
}

/**
 * null  = the hash distance is in the uninformative middle band
 * 0     = the photos clearly show different scenes (evidence against)
 * 0..1  = the photos look like the same thing (evidence for)
 */
function imageSignal(distance?: number | null): number | null {
  if (distance == null) return null;
  if (distance >= PHASH.different) return 0;
  if (distance <= PHASH.same) return clamp01(1 - distance / PHASH.different);
  return null;
}

export type DedupeDecision = "auto" | "confirm" | "new";

/**
 * Location alone never triggers a silent merge.
 *
 * Auto-attaching on proximity by itself is how two genuinely separate potholes
 * become one ticket and one of them never gets fixed. So a silent merge also
 * requires corroboration: a matching photo, matching wording, or an issue
 * recent enough that a repeat report is almost certainly about the same thing.
 * Everything else falls through to asking the citizen, which is cheap.
 */
export function decide(breakdown: ScoreBreakdown | null): DedupeDecision {
  if (!breakdown) return "new";

  if (breakdown.score >= THRESHOLDS.auto) {
    const corroborated =
      (breakdown.image !== null && breakdown.image > 0) ||
      breakdown.text !== null ||
      breakdown.ageDays <= RECENT_DAYS;
    return corroborated ? "auto" : "confirm";
  }

  if (breakdown.score >= THRESHOLDS.confirm) return "confirm";
  return "new";
}

/** The search radius for a category, widened by the reporter's GPS accuracy. */
export function searchRadiusM(categoryRadiusM: number, accuracyM: number): number {
  return categoryRadiusM + Math.min(Math.max(0, accuracyM), MAX_ACCURACY_ALLOWANCE_M);
}

function clamp01(v: number) {
  if (Number.isNaN(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function round3(v: number) {
  return Math.round(v * 1000) / 1000;
}
