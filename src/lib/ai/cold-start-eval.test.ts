// Evaluates the no-history (profile) guess on real people: 28 adults whose bench press
// was tested at 3-7 reps to failure (Aalborg University, CC BY 4.0, see data/aalborg-bench.csv).
//
// The first workout is meant to be light. This checks that it really is: the coach's first
// bench set must be doable (the person could lift it for the prescribed reps) for nearly
// everyone, because a guess that's too heavy is the one mistake a beginner can't undo.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Experience } from "./catalog";
import { epley, estimateExercise, type CoachProfile } from "./estimator";
import { suggestStart } from "./prescribe";
import type { Exercise } from "../types";

const CSV = join(process.cwd(), "src", "lib", "ai", "data", "aalborg-bench.csv");

/**
 * Whole years of training (0-5) mapped to the questionnaire's answers: "New to it", "1–3 years",
 * "3+ years". The data can't tell "under a year" apart, so that answer isn't tested here.
 */
const experienceFor = (years: number): Experience => (years === 0 ? "new" : years < 3 ? "1_to_3" : "over_3");

interface Person {
  profile: CoachProfile;
  /** measured 1RM (kg), Epley from the 3-7RM test, the same formula the app uses */
  max: number;
}

function people(): Person[] {
  return readFileSync(CSV, "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .slice(1)
    .map((line) => {
      const [, sex, age, bw, years, kg, reps] = line.split(",");
      return {
        profile: { sex: sex as "male" | "female", age: Number(age), bodyweightKg: Number(bw), experience: experienceFor(Number(years)) },
        max: epley(Number(kg), Number(reps)),
      };
    });
}

const bench: Exercise = { id: "bench", ownerId: null, slug: "bench-press", name: "Bench press", kind: "strength", primaryMuscle: "chest", equipment: "barbell", weightIncrementKg: 2.5, archived: false };
const NOW = new Date("2026-01-01T12:00:00Z");
const guess = (p: Person) => estimateExercise(bench, [], p.profile, NOW)!;
/** The first set the coach suggests, and whether this person could actually do it. */
function firstSet(p: Person, reps: number) {
  const s = suggestStart(bench, guess(p), { sets: 3, reps, restSeconds: 120 }, "kg")!;
  return { kg: s.values.weightKg!, doable: epley(s.values.weightKg!, reps) <= p.max };
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

describe("profile guess on 28 tested adults (bench press)", () => {
  const all = people();

  it("loads the test data", () => {
    expect(all).toHaveLength(28);
  });

  it("the first bench set is doable for at least 9 in 10 people, at every rep target", () => {
    const rows = [5, 8, 12, 15].map((reps) => ({ reps, doable: all.filter((p) => firstSet(p, reps).doable).length / all.length }));
    const levels: Experience[] = ["new", "1_to_3", "over_3"];
    console.log(`\nProfile guess vs measured bench max (${all.length} people):`);
    console.table(
      levels.map((level) => {
        const group = all.filter((p) => p.profile.experience === level);
        const err = group.map((p) => (guess(p).value - p.max) / p.max);
        return { experience: level, people: group.length, "mean error (%)": +(mean(err.map(Math.abs)) * 100).toFixed(1), "too heavy by (%)": +(mean(err) * 100).toFixed(1), "8-rep set doable": `${group.filter((p) => firstSet(p, 8).doable).length}/${group.length}` };
      }),
    );
    console.table(rows.map((r) => ({ "target reps": r.reps, "first set doable (%)": +(r.doable * 100).toFixed(0) })));
    for (const r of rows) expect(r.doable, `${r.reps}-rep first set`).toBeGreaterThanOrEqual(0.9);
  });

  it("errs light: the typical guess is at or below the real max in every experience group", () => {
    for (const level of ["new", "1_to_3", "over_3"] as const) {
      const group = all.filter((p) => p.profile.experience === level);
      expect(median(group.map((p) => guess(p).value / p.max)), level).toBeLessThanOrEqual(1);
    }
  });
});
