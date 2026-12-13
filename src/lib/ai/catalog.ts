// What the AI knows about each built-in exercise (keyed by slug): the movement
// pattern it trains, the minimum equipment it needs, and how to estimate it from the
// three lifts the population model predicts.
//
// Ratios are strength relationships between lifts (estimated one-rep maxes), used
// only until the user has logged the exercise. Dumbbell values are per dumbbell.
//
// Where they come from (ml/exercise_ratios.py, details in ml/DATA_SOURCES.md):
// - lateral raise, lat pulldown, triceps pushdown: measured on 28 tested adults
//   (Aalborg University), checked by exercise-ratio-eval.test.ts.
// - barbell row: Hardy (below) gives 0.83 unscaled; two lab studies measured
//   0.91-0.92 (testing only, licences unverified). Set just under both: 0.8.
// - other dumbbell lifts, Romanian deadlift, hip thrust, leg press: median logged
//   sets of thousands of app users (Hardy 2026), scaled by 0.85 to remove their
//   warm-up bias, rounded down.
// - overhead press, calf raise, goblet squat, lunge, dumbbell RDL, kettlebell swing
//   and dumbbell triceps extension: hand-set, no usable data yet. Squat, bench and
//   deadlift are the anchors themselves (ratio 1).
// When the sources disagree, the lower ratio wins: a first set that's too light
// costs one easy session, one that's too heavy can't be done.
//
// Custom exercises aren't in this table. When the user gives one a movement type,
// customEntry() below borrows from the built-ins with the same movement.

import type { Equipment, Exercise, Movement } from "../types";

/** The movement an exercise trains. Custom exercises can pick one too (exercises.movement). */
export type Pattern = Movement;

export type EquipmentLevel = "gym" | "dumbbells" | "bodyweight";
export type Anchor = "squat" | "bench" | "deadlift";
export type Experience = "new" | "under_1" | "1_to_3" | "over_3";

export interface CatalogEntry {
  pattern: Pattern;
  /** least equipment that allows it: bodyweight ⊂ dumbbells ⊂ gym */
  needs: EquipmentLevel;
  compound: boolean;
  /** strength: estimated 1RM = anchor lift × ratio */
  anchor?: { lift: Anchor; ratio: number };
  /** bodyweight: reps an average person can do in one set, by experience (male reference) */
  reps?: Record<Experience, number>;
  /** timed: seconds an average person can hold, by experience */
  seconds?: Record<Experience, number>;
  /** female reps/seconds relative to the male reference (bodyweight & timed) */
  femaleFactor?: number;
  /** cardio: pace (s/km) relative to running; 0 = no meaningful distance (no starting guess) */
  paceFactor?: number;
}

const R = (n: number, u: number, m: number, o: number): Record<Experience, number> => ({ new: n, under_1: u, "1_to_3": m, over_3: o });

export const CATALOG: Record<string, CatalogEntry> = {
  // ---- barbell / machine (gym)
  "bench-press": { pattern: "h_push", needs: "gym", compound: true, anchor: { lift: "bench", ratio: 1 } },
  "overhead-press": { pattern: "v_push", needs: "gym", compound: true, anchor: { lift: "bench", ratio: 0.62 } },
  "incline-db-press": { pattern: "h_push", needs: "dumbbells", compound: true, anchor: { lift: "bench", ratio: 0.37 } },
  "lateral-raise": { pattern: "delts", needs: "dumbbells", compound: false, anchor: { lift: "bench", ratio: 0.14 } },
  deadlift: { pattern: "hinge", needs: "gym", compound: true, anchor: { lift: "deadlift", ratio: 1 } },
  "barbell-row": { pattern: "h_pull", needs: "gym", compound: true, anchor: { lift: "bench", ratio: 0.8 } },
  "lat-pulldown": { pattern: "v_pull", needs: "gym", compound: true, anchor: { lift: "bench", ratio: 0.6 } },
  "bicep-curl": { pattern: "biceps", needs: "dumbbells", compound: false, anchor: { lift: "bench", ratio: 0.2 } },
  "triceps-pushdown": { pattern: "triceps", needs: "gym", compound: false, anchor: { lift: "bench", ratio: 0.23 } },
  squat: { pattern: "squat", needs: "gym", compound: true, anchor: { lift: "squat", ratio: 1 } },
  "romanian-deadlift": { pattern: "hinge", needs: "gym", compound: true, anchor: { lift: "deadlift", ratio: 0.7 } },
  "leg-press": { pattern: "squat", needs: "gym", compound: true, anchor: { lift: "squat", ratio: 1.45 } },
  "hip-thrust": { pattern: "glutes", needs: "gym", compound: true, anchor: { lift: "deadlift", ratio: 0.75 } },
  "calf-raise": { pattern: "calves", needs: "gym", compound: false, anchor: { lift: "squat", ratio: 0.8 } },

  // ---- dumbbells / kettlebell (home with weights)
  "db-bench-press": { pattern: "h_push", needs: "dumbbells", compound: true, anchor: { lift: "bench", ratio: 0.4 } },
  "db-shoulder-press": { pattern: "v_push", needs: "dumbbells", compound: true, anchor: { lift: "bench", ratio: 0.3 } },
  "db-row": { pattern: "h_pull", needs: "dumbbells", compound: true, anchor: { lift: "bench", ratio: 0.35 } },
  "goblet-squat": { pattern: "squat", needs: "dumbbells", compound: true, anchor: { lift: "squat", ratio: 0.35 } },
  "db-romanian-deadlift": { pattern: "hinge", needs: "dumbbells", compound: true, anchor: { lift: "deadlift", ratio: 0.25 } },
  "db-lunge": { pattern: "lunge", needs: "dumbbells", compound: true, anchor: { lift: "squat", ratio: 0.17 } },
  "bulgarian-split-squat": { pattern: "lunge", needs: "dumbbells", compound: true, anchor: { lift: "squat", ratio: 0.2 } },
  "db-triceps-extension": { pattern: "triceps", needs: "dumbbells", compound: false, anchor: { lift: "bench", ratio: 0.2 } },
  "kettlebell-swing": { pattern: "glutes", needs: "dumbbells", compound: true, anchor: { lift: "deadlift", ratio: 0.25 } },

  // ---- bodyweight (reps)
  "push-up": { pattern: "h_push", needs: "bodyweight", compound: true, reps: R(8, 15, 25, 35), femaleFactor: 0.5 },
  "pike-push-up": { pattern: "v_push", needs: "bodyweight", compound: true, reps: R(3, 6, 10, 14), femaleFactor: 0.5 },
  "inverted-row": { pattern: "h_pull", needs: "bodyweight", compound: true, reps: R(5, 8, 12, 15), femaleFactor: 0.6 },
  "pull-up": { pattern: "v_pull", needs: "gym", compound: true, reps: R(1, 4, 8, 12), femaleFactor: 0.35 },
  "chin-up": { pattern: "v_pull", needs: "gym", compound: true, reps: R(1, 5, 9, 13), femaleFactor: 0.4 },
  dip: { pattern: "triceps", needs: "gym", compound: true, reps: R(3, 8, 14, 20), femaleFactor: 0.4 },
  "bench-dip": { pattern: "triceps", needs: "bodyweight", compound: false, reps: R(8, 12, 18, 25), femaleFactor: 0.7 },
  "hanging-leg-raise": { pattern: "core", needs: "gym", compound: false, reps: R(5, 8, 12, 15), femaleFactor: 0.7 },
  "bodyweight-squat": { pattern: "squat", needs: "bodyweight", compound: true, reps: R(15, 20, 30, 40), femaleFactor: 0.9 },
  "walking-lunge": { pattern: "lunge", needs: "bodyweight", compound: true, reps: R(8, 10, 15, 20), femaleFactor: 0.9 },
  "glute-bridge": { pattern: "glutes", needs: "bodyweight", compound: false, reps: R(15, 20, 25, 30), femaleFactor: 1 },
  burpee: { pattern: "conditioning", needs: "bodyweight", compound: true, reps: R(8, 10, 15, 20), femaleFactor: 0.8 },

  // ---- timed holds
  plank: { pattern: "core", needs: "bodyweight", compound: false, seconds: R(30, 45, 75, 105), femaleFactor: 0.9 },
  "side-plank": { pattern: "core", needs: "bodyweight", compound: false, seconds: R(20, 30, 45, 60), femaleFactor: 0.9 },
  "hollow-hold": { pattern: "core", needs: "bodyweight", compound: false, seconds: R(15, 20, 30, 45), femaleFactor: 0.9 },
  "dead-hang": { pattern: "v_pull", needs: "gym", compound: false, seconds: R(15, 25, 40, 60), femaleFactor: 0.7 },
  "wall-sit": { pattern: "squat", needs: "bodyweight", compound: false, seconds: R(30, 45, 60, 90), femaleFactor: 0.9 },

  // ---- cardio
  running: { pattern: "cardio", needs: "bodyweight", compound: true },
  cycling: { pattern: "cardio", needs: "gym", compound: true, paceFactor: 0.4 }, // ~2.5× running speed
  rowing: { pattern: "cardio", needs: "gym", compound: true, paceFactor: 0.75 }, // ~2:00/500 m for a 5:20/km runner
  "jump-rope": { pattern: "cardio", needs: "bodyweight", compound: true, paceFactor: 0 },
};

const LEVEL_RANK: Record<EquipmentLevel, number> = { bodyweight: 0, dumbbells: 1, gym: 2 };

/** Can someone with `available` equipment do an exercise that needs `needs`? */
export function equipmentAllows(available: EquipmentLevel, needs: EquipmentLevel) {
  return LEVEL_RANK[needs] <= LEVEL_RANK[available];
}

/** Movements trained as single-joint accessory work (the rest count as compound). */
export const ISOLATION: Pattern[] = ["biceps", "triceps", "delts", "calves", "core"];

/** How the equipment a custom exercise lists maps to what the AI's locations offer. */
export function equipmentLevel(equipment: Equipment): EquipmentLevel {
  if (equipment === "dumbbell" || equipment === "kettlebell") return "dumbbells";
  if (equipment === "bodyweight" || equipment === "band" || equipment === "none") return "bodyweight";
  return "gym"; // barbell, machine, cable, cardio machine
}

/**
 * A custom exercise is unknown, so its first guess starts this far below the most cautious
 * built-in it resembles. A first set that's too light costs one easy session.
 */
export const CUSTOM_CAUTION = 0.8;

const min = (xs: number[]) => (xs.length ? Math.min(...xs) : undefined);
const minRecord = (rs: Record<Experience, number>[]): Record<Experience, number> | undefined =>
  rs.length ? R(...(["new", "under_1", "1_to_3", "over_3"] as const).map((k) => Math.min(...rs.map((r) => r[k]))) as [number, number, number, number]) : undefined;
const scale = (r: Record<Experience, number> | undefined) => r && R(r.new * CUSTOM_CAUTION, r.under_1 * CUSTOM_CAUTION, r["1_to_3"] * CUSTOM_CAUTION, r.over_3 * CUSTOM_CAUTION);

/**
 * Builds what the AI knows about a custom exercise from its movement, type and equipment:
 * the most cautious built-in with the same movement, made CUSTOM_CAUTION lighter.
 * Strength ratios come from built-ins with the same equipment level. Without one, a gym
 * exercise may borrow a dumbbell ratio (per dumbbell, so light, which is safe), never the
 * other way round.
 * Unknown cardio machines get no pace guess.
 */
export function customEntry(ex: Pick<Exercise, "kind" | "equipment" | "movement">): CatalogEntry | undefined {
  const pattern = ex.movement;
  if (!pattern) return undefined;
  const needs = equipmentLevel(ex.equipment);
  const entry: CatalogEntry = { pattern, needs, compound: !ISOLATION.includes(pattern) };
  const same = Object.values(CATALOG).filter((c) => c.pattern === pattern);
  switch (ex.kind) {
    case "strength": {
      const loaded = same.filter((c) => c.anchor);
      const sameLevel = loaded.filter((c) => c.needs === needs);
      const fits = sameLevel.length ? sameLevel : loaded.filter((c) => LEVEL_RANK[c.needs] < LEVEL_RANK[needs]);
      if (needs === "bodyweight" || !fits.length) break; // bands and no-equipment loads: no sensible kg guess
      // Anchor on the lift of the most cautious match; ratios on other anchors aren't comparable.
      const lightest = fits.reduce((a, b) => (b.anchor!.ratio < a.anchor!.ratio ? b : a));
      const ratios = fits.filter((c) => c.anchor!.lift === lightest.anchor!.lift).map((c) => c.anchor!.ratio);
      entry.anchor = { lift: lightest.anchor!.lift, ratio: min(ratios)! * CUSTOM_CAUTION };
      break;
    }
    case "bodyweight": {
      const fits = same.filter((c) => c.reps);
      entry.reps = scale(minRecord(fits.map((c) => c.reps!)));
      entry.femaleFactor = min(fits.map((c) => c.femaleFactor ?? 1));
      break;
    }
    case "timed": {
      const fits = same.filter((c) => c.seconds);
      entry.seconds = scale(minRecord(fits.map((c) => c.seconds!)));
      entry.femaleFactor = min(fits.map((c) => c.femaleFactor ?? 1));
      break;
    }
    case "cardio":
      entry.paceFactor = 0;
      break;
  }
  return entry;
}

/** What the AI knows about an exercise: the catalog for built-ins, `customEntry` for custom ones with a movement. */
export function catalogEntry(ex: Pick<Exercise, "slug" | "kind" | "equipment" | "movement">): CatalogEntry | undefined {
  if (ex.slug) return CATALOG[ex.slug];
  return customEntry(ex);
}

/** Body areas the questionnaire offers as "focus", mapped to movement patterns. */
export const FOCUS_PATTERNS: Record<string, Pattern[]> = {
  chest: ["h_push"],
  back: ["h_pull", "v_pull"],
  shoulders: ["v_push", "delts"],
  arms: ["biceps", "triceps"],
  legs: ["squat", "hinge", "lunge", "calves"],
  glutes: ["glutes", "hinge", "lunge"],
  core: ["core"],
};
