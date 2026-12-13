// Estimates how strong someone currently is on an exercise, blending the population
// model (profile) with their own logged sets. With no history the profile decides;
// each logged session shifts the estimate towards what they actually did.

import { catalogEntry, type Anchor, type Experience } from "./catalog";
import { DEFAULT_BODYWEIGHT, predictOneRepMax, type Sex } from "./population";
import { checkSet } from "../limits";
import type { Exercise, Workout } from "../types";

/** A logged working set the AI should learn from: done, not a warm-up, and physically possible. */
const usable = (ex: Exercise, s: Workout["exercises"][number]["sets"][number]) => s.completed && s.type !== "warmup" && checkSet(ex, s, "kg") === null;

export interface CoachProfile {
  sex: Sex;
  age?: number;
  bodyweightKg?: number;
  experience: Experience;
  /** the built-in squat, bench and deadlift, so a new exercise can be guessed from the user's own lift */
  anchorLifts?: Partial<Record<Anchor, Exercise>>;
}

/** Metric per kind: strength → est. 1RM (kg); bodyweight → max reps; timed → seconds; cardio → pace (s/km). */
export interface Estimate {
  value: number;
  source: "profile" | "history" | "blend";
  sessions: number;
  daysSinceLast?: number;
  /** last session's working sets, newest first (for progression rules) */
  lastSets?: { weightKg?: number; reps?: number; durationS?: number; distanceM?: number; feel?: number }[];
  /** sessions in a row where reps fell short of the first set's reps */
  missesInARow: number;
  /** a first guess worked out from this logged lift (its name) instead of the profile */
  basedOn?: string;
}

const DAY = 86_400_000;
/** Tunable settings. Defaults were chosen on the first half of a real training log (see history-eval.test.ts). */
export interface EstimatorSettings {
  /** a profile guess counts as this many sessions of real data */
  priorWeight: number;
  /** recent sessions count more: weight halves every N days */
  halfLifeDays: number;
  /** how many recent sessions to look at */
  maxSessions: number;
  /** never estimate below this fraction of the latest session (0 = off) */
  latestFloor: number;
}

export const ESTIMATOR_DEFAULTS: EstimatorSettings = { priorWeight: 0.5, halfLifeDays: 14, maxSessions: 4, latestFloor: 0 };

export function epley(weightKg: number, reps: number) {
  return reps <= 1 ? weightKg : weightKg * (1 + reps / 30);
}

/** Reps you probably had left: "too easy" ≈ 3, "just right" ≈ 1, "too hard" ≈ 0. */
function repsInReserve(feel?: number) {
  return feel === 1 ? 3 : feel === -1 ? 0 : 1;
}

/** Profile-only estimate. `undefined` when the AI knows nothing about it (a custom exercise without a movement, or no usable match). */
export function priorEstimate(ex: Exercise, p: CoachProfile): number | undefined {
  const c = catalogEntry(ex);
  if (!c) return undefined;
  const bw = p.bodyweightKg ?? DEFAULT_BODYWEIGHT[p.sex];
  const sexFactor = (f = 1) => (p.sex === "female" ? f : p.sex === "unspecified" ? (1 + f) / 2 : 1);
  switch (ex.kind) {
    case "strength":
      return c.anchor ? predictOneRepMax(c.anchor.lift, p.sex, p.experience, p.age, p.bodyweightKg) * c.anchor.ratio : undefined;
    case "bodyweight": {
      if (!c.reps) return undefined;
      const ref = DEFAULT_BODYWEIGHT[p.sex];
      return Math.max(1, c.reps[p.experience] * sexFactor(c.femaleFactor) * Math.sqrt(ref / bw));
    }
    case "timed":
      return c.seconds ? c.seconds[p.experience] * sexFactor(c.femaleFactor) : undefined;
    case "cardio": {
      // Running paces; other machines scale by their catalogue factor (cycling covers a km much faster).
      const factor = c.paceFactor ?? 1;
      if (factor <= 0) return undefined;
      const base = { new: 420, under_1: 390, "1_to_3": 345, over_3: 315 }[p.experience] * factor;
      const sexAdj = p.sex === "female" ? 25 : p.sex === "unspecified" ? 12 : 0;
      const ageAdj = p.age && p.age > 35 ? 1 + (p.age - 35) * 0.005 : 1;
      return (base + sexAdj * factor) * ageAdj; // the sex offset is a running-pace difference too
    }
  }
}

/** One session's value for the exercise, from its completed working sets. */
function sessionValue(ex: Exercise, sets: Workout["exercises"][number]["sets"], bodyweightKg: number): number | undefined {
  const working = sets.filter((s) => usable(ex, s));
  if (!working.length) return undefined;
  const feelOf = (s: (typeof working)[number]) => s.feel;
  switch (ex.kind) {
    case "strength": {
      const vals = working.filter((s) => (s.reps ?? 0) >= 1 && (s.reps ?? 0) <= 15 && (s.weightKg ?? 0) > 0).map((s) => epley(s.weightKg!, s.reps! + repsInReserve(feelOf(s))));
      return vals.length ? Math.max(...vals) : undefined;
    }
    case "bodyweight": {
      // Added weight counts as extra reps (roughly: 10% of body weight ≈ 3 reps).
      const vals = working.filter((s) => (s.reps ?? 0) > 0).map((s) => (s.reps! + (feelOf(s) === 1 ? 2 : 0)) * (1 + ((s.weightKg ?? 0) / bodyweightKg) * 1));
      return vals.length ? Math.max(...vals) : undefined;
    }
    case "timed": {
      const vals = working.filter((s) => (s.durationS ?? 0) > 0).map((s) => s.durationS! * (feelOf(s) === 1 ? 1.1 : 1));
      return vals.length ? Math.max(...vals) : undefined;
    }
    case "cardio": {
      const vals = working
        .filter((s) => (s.durationS ?? 0) > 0 && (s.distanceM ?? 0) >= 200)
        .map((s) => (s.durationS! / (s.distanceM! / 1000)) * (feelOf(s) === 1 ? 0.97 : feelOf(s) === -1 ? 1.03 : 1));
      return vals.length ? Math.min(...vals) : undefined;
    }
  }
}

/** `workouts` newest first. */
export function estimateExercise(ex: Exercise, workouts: Workout[], p: CoachProfile, now = new Date(), opts: EstimatorSettings = ESTIMATOR_DEFAULTS): Estimate | null {
  const bw = p.bodyweightKg ?? DEFAULT_BODYWEIGHT[p.sex];
  const sessions: { at: number; value: number; sets: Workout["exercises"][number]["sets"] }[] = [];
  for (const w of workouts) {
    if (sessions.length >= opts.maxSessions) break;
    for (const we of w.exercises) {
      if (we.exerciseId !== ex.id) continue;
      const v = sessionValue(ex, we.sets, bw);
      if (v !== undefined && v > 0) sessions.push({ at: Date.parse(w.startedAt), value: v, sets: we.sets });
    }
  }
  const prior = priorEstimate(ex, p);
  if (!sessions.length && prior === undefined) return null;

  let value: number;
  let source: Estimate["source"];
  let daysSinceLast: number | undefined;
  let missesInARow = 0;

  let basedOn: string | undefined;
  if (!sessions.length) {
    value = prior!;
    source = "profile";
    // Never done this one, but the lift its ratio is measured against has been logged:
    // the user's own squat/bench/deadlift beats the population guess (higher or lower).
    const related = relatedLiftPrior(ex, workouts, p, now, opts);
    if (related) {
      value = related.value;
      basedOn = related.name;
    }
  } else {
    const latest = sessions[0].at;
    let num = 0;
    let den = 0;
    for (const s of sessions) {
      const w = 0.5 ** ((latest - s.at) / DAY / opts.halfLifeDays);
      num += w * s.value;
      den += w;
    }
    const fromHistory = num / den;
    // The profile guess only fills in for missing data: it may pull the estimate UP
    // (light calibration sets understate a strong lifter) but never below the history.
    // The history itself is an average, so after a jump in weight it can trail the
    // latest session. A hard floor here predicts worse (14.4% → 15.3% held-out error),
    // so suggestStart enforces "never below what was just lifted" on the suggested load instead.
    const lowerIsBetter = ex.kind === "cardio";
    const priorIsHigher = prior !== undefined && (lowerIsBetter ? prior < fromHistory : prior > fromHistory);
    value = priorIsHigher ? (num + opts.priorWeight * prior!) / (den + opts.priorWeight) : fromHistory;
    // The latest session is the best evidence of today's level: never estimate far below it.
    if (opts.latestFloor > 0) value = ex.kind === "cardio" ? Math.min(value, sessions[0].value * (2 - opts.latestFloor)) : Math.max(value, sessions[0].value * opts.latestFloor);
    source = priorIsHigher && sessions.length < 3 ? "blend" : "history";

    // Time off: lose ~1% per week after two weeks away (capped at 15%). This is the one
    // deliberate way a suggestion can go below the last session (detraining is real).
    daysSinceLast = Math.floor((now.getTime() - latest) / DAY);
    if (daysSinceLast > 14) {
      const loss = Math.min(0.15, ((daysSinceLast - 14) / 7) * 0.01);
      value = ex.kind === "cardio" ? value * (1 + loss) : value * (1 - loss);
    }

    // Consecutive sessions where a later set fell 2+ reps short of the first one.
    for (const s of sessions) {
      const working = s.sets.filter((x) => usable(ex, x) && x.reps);
      const target = working[0]?.reps ?? 0;
      if (working.length > 1 && working.some((x) => (x.reps ?? 0) <= target - 2)) missesInARow++;
      else break;
    }
  }

  const lastSets = sessions[0]?.sets
    .filter((s) => usable(ex, s))
    .map((s) => ({ weightKg: s.weightKg, reps: s.reps, durationS: s.durationS, distanceM: s.distanceM, feel: s.feel }));

  return { value, source, sessions: sessions.length, daysSinceLast, lastSets, missesInARow, basedOn };
}

/**
 * A ratio estimated from the population says how two lifts usually compare, not how they
 * compare for this person, so a guess made from their own lift is taken this much lighter.
 * The first session is still a light calibration set on top (see suggestStart).
 */
export const RELATED_LIFT_CAUTION = 0.9;

/** Estimated max from the user's logged anchor lift × the exercise's ratio, or undefined if they haven't logged it. */
function relatedLiftPrior(ex: Exercise, workouts: Workout[], p: CoachProfile, now: Date, opts: EstimatorSettings): { value: number; name: string } | undefined {
  if (ex.kind !== "strength") return undefined;
  const anchor = catalogEntry(ex)?.anchor;
  const lift = anchor && p.anchorLifts?.[anchor.lift];
  if (!anchor || !lift || lift.id === ex.id) return undefined;
  const est = estimateExercise(lift, workouts, { ...p, anchorLifts: undefined }, now, opts);
  if (!est || est.sessions === 0) return undefined;
  return { value: est.value * anchor.ratio * RELATED_LIFT_CAUTION, name: lift.name };
}
