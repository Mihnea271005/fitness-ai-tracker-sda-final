// Evaluates the strength ratios between exercises (catalog.ts) on real people: 28 adults
// whose bench press, lateral raise, lat pulldown and triceps extension were each tested
// at 3-7 reps to failure (Aalborg University, CC BY 4.0, see data/aalborg-exercises.csv,
// built by ml/exercise_ratios.py).
//
// Two checks: how close "bench max × ratio" lands to each person's measured max, and,
// end to end from the profile alone, whether the coach's first set is doable.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG, type Experience } from "./catalog";
import { epley, estimateExercise, type CoachProfile } from "./estimator";
import { suggestStart } from "./prescribe";
import type { Exercise } from "../types";

const CSV = join(process.cwd(), "src", "lib", "ai", "data", "aalborg-exercises.csv");

/** Same mapping as cold-start-eval.test.ts: "under a year" can't be told apart in this data. */
const experienceFor = (years: number): Experience => (years === 0 ? "new" : years < 3 ? "1_to_3" : "over_3");

// The catalog exercise each tested exercise stands for, and its library load step.
// Lat pulldown and triceps were tested on cable stacks, the lateral raise with dumbbells.
const TESTED = [
  { column: "lateral_raise", slug: "lateral-raise", muscle: "shoulders", equipment: "dumbbell", inc: 1 },
  { column: "lat_pulldown", slug: "lat-pulldown", muscle: "back", equipment: "cable", inc: 2.5 },
  { column: "triceps", slug: "triceps-pushdown", muscle: "triceps", equipment: "cable", inc: 2.5 },
] as const;

interface Person {
  profile: CoachProfile;
  /** measured 1RM (kg) per column, Epley from the 3-7RM test */
  max: Record<string, number>;
}

function people(): Person[] {
  const lines = readFileSync(CSV, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  const head = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const v = Object.fromEntries(line.split(",").map((x, i) => [head[i], x]));
    const max: Record<string, number> = {};
    for (const c of ["bench", ...TESTED.map((t) => t.column)]) max[c] = epley(Number(v[`${c}_kg`]), Number(v[`${c}_reps`]));
    return {
      profile: { sex: v.sex as "male" | "female", age: Number(v.age), bodyweightKg: Number(v.bodyweight_kg), experience: experienceFor(Number(v.years_training)) },
      max,
    };
  });
}

const exercise = (t: (typeof TESTED)[number]): Exercise => ({ id: t.slug, ownerId: null, slug: t.slug, name: t.slug, kind: "strength", primaryMuscle: t.muscle, equipment: t.equipment, weightIncrementKg: t.inc, archived: false });
const NOW = new Date("2026-01-01T12:00:00Z");
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe("exercise ratios on 28 tested adults", () => {
  const all = people();

  it("loads the test data", () => {
    expect(all).toHaveLength(28);
    for (const p of all) for (const m of Object.values(p.max)) expect(m).toBeGreaterThan(0);
  });

  it("bench max × ratio lands within 20% of the measured max on average", () => {
    const rows = TESTED.map((t) => {
      const ratio = CATALOG[t.slug].anchor!.ratio;
      const err = all.map((p) => (p.max.bench * ratio - p.max[t.column]) / p.max[t.column]);
      return { exercise: t.slug, ratio, "mean error (%)": +(mean(err.map(Math.abs)) * 100).toFixed(1), "too heavy by (%)": +(mean(err) * 100).toFixed(1) };
    });
    console.log("\nCatalog ratio × measured bench max vs measured max:");
    console.table(rows);
    for (const r of rows) expect(r["mean error (%)"], r.exercise).toBeLessThan(20);
  });

  it("from the profile alone, the first set is doable for at least 9 in 10 people", () => {
    const rows = TESTED.flatMap((t) =>
      [8, 12].map((reps) => {
        const ex = exercise(t);
        const doable = all.filter((p) => {
          const s = suggestStart(ex, estimateExercise(ex, [], p.profile, NOW), { sets: 3, reps, restSeconds: 90 }, "kg")!;
          return epley(s.values.weightKg!, reps) <= p.max[t.column];
        }).length;
        return { exercise: t.slug, reps, doable: doable / all.length };
      }),
    );
    console.table(rows.map((r) => ({ ...r, doable: `${Math.round(r.doable * 100)}%` })));
    for (const r of rows) expect(r.doable, `${r.exercise} × ${r.reps}`).toBeGreaterThanOrEqual(0.9);
  });

  it("as custom exercises (only movement and equipment known), the first set is doable for at least 9 in 10 people", () => {
    // The same tests, as if each exercise were one the user made up: no slug, so the AI
    // only has the movement and equipment to go on (customEntry in catalog.ts).
    const AS_CUSTOM = [
      { column: "bench", movement: "h_push", muscle: "chest", equipment: "barbell", inc: 2.5 },
      { column: "lateral_raise", movement: "delts", muscle: "shoulders", equipment: "dumbbell", inc: 1 },
      { column: "lat_pulldown", movement: "v_pull", muscle: "back", equipment: "cable", inc: 2.5 },
      { column: "triceps", movement: "triceps", muscle: "triceps", equipment: "cable", inc: 2.5 },
    ] as const;
    const rows = AS_CUSTOM.flatMap((t) =>
      [8, 12].map((reps) => {
        const ex: Exercise = { id: `custom-${t.column}`, ownerId: "u1", slug: null, name: t.column, kind: "strength", primaryMuscle: t.muscle, equipment: t.equipment, weightIncrementKg: t.inc, archived: false, movement: t.movement };
        const sets = all.map((p) => suggestStart(ex, estimateExercise(ex, [], p.profile, NOW), { sets: 3, reps, restSeconds: 90 }, "kg"));
        expect(sets.every(Boolean), `${t.column}: every person gets a first set`).toBe(true);
        const ratio = all.map((p, i) => epley(sets[i]!.values.weightKg!, reps) / p.max[t.column]);
        return { exercise: `custom ${t.column}`, reps, doable: ratio.filter((r) => r <= 1).length / all.length, "first set / max": +mean(ratio).toFixed(2) };
      }),
    );
    console.table(rows.map((r) => ({ ...r, doable: `${Math.round(r.doable * 100)}%` })));
    for (const r of rows) expect(r.doable, `${r.exercise} × ${r.reps}`).toBeGreaterThanOrEqual(0.9);
  });
});
