// Checks the movement suggestions for custom exercises (movement.ts) and what the AI then
// knows about a custom exercise (customEntry in catalog.ts).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG, CUSTOM_CAUTION, catalogEntry, customEntry } from "./catalog";
import { buildIndex, datasetPairs, suggestMovement, words } from "./movement";
import type { Exercise, Movement } from "../types";

/** Built-in exercises as the app shows them: (slug, display name) from the seed migrations. */
function builtInNames(): { slug: string; name: string; kind: string }[] {
  const out: { slug: string; name: string; kind: string }[] = [];
  for (const file of ["0002_training_data.sql", "0003_ai_coach.sql"]) {
    const sql = readFileSync(join(process.cwd(), "supabase", "migrations", file), "utf8");
    for (const m of sql.matchAll(/\(null,\s*'([a-z0-9-]+)',\s*'([^']+)',\s*'([a-z]+)'/g)) out.push({ slug: m[1], name: m[2], kind: m[3] });
  }
  return out;
}

describe("movement suggestions from a name", () => {
  it("expands short forms and plurals", () => {
    expect(words("DB Rows")).toEqual(["dumbbell", "row"]);
    expect(words("Pull-ups")).toEqual(["pull", "up"]);
    expect(words("RDL")).toEqual(["romanian", "deadlift"]);
  });

  it("labels the app's built-in exercises from their names alone, using only the dataset", () => {
    const datasetOnly = buildIndex(datasetPairs());
    const all = builtInNames().filter((b) => CATALOG[b.slug]);
    expect(all.length).toBeGreaterThanOrEqual(40);
    const misses: string[] = [];
    let none = 0;
    for (const b of all) {
      const got = suggestMovement(b.name, b.kind as Exercise["kind"], datasetOnly);
      if (got === null) none++;
      else if (got !== CATALOG[b.slug].pattern) misses.push(`${b.name}: ${got} (should be ${CATALOG[b.slug].pattern})`);
    }
    const right = all.length - misses.length - none;
    console.log(`\nBuilt-in names: ${right}/${all.length} right, ${none} no suggestion, ${misses.length} wrong`);
    if (misses.length) console.log(misses.join("\n"));
    // A wrong suggestion is worse than none (the user may not notice it).
    expect(right / all.length).toBeGreaterThanOrEqual(0.85);
    expect(misses.length / all.length).toBeLessThanOrEqual(0.1);
  });

  // Common custom exercises the built-in library doesn't have.
  const COMMON: [string, Movement][] = [
    ["Hack Squat", "squat"],
    ["Smith Machine Squat", "squat"],
    ["Leg Extension", "squat"],
    ["Lying Leg Curl", "hinge"],
    ["Good Morning", "hinge"],
    ["Step-ups", "lunge"],
    ["Cable Fly", "h_push"],
    ["Machine Chest Press", "h_push"],
    ["Arnold Press", "v_push"],
    ["Machine Shoulder Press", "v_push"],
    ["Face Pull", "delts"],
    ["Cable Lateral Raise", "delts"],
    ["Seated Cable Row", "h_pull"],
    ["T-Bar Row", "h_pull"],
    ["Pendlay Row", "h_pull"],
    ["Close-grip Lat Pulldown", "v_pull"],
    ["Weighted Pull-ups", "v_pull"],
    ["Preacher Curl", "biceps"],
    ["Zottman Curl", "biceps"],
    ["Hammer Curls", "biceps"],
    ["Skull Crusher", "triceps"],
    ["Overhead Cable Triceps Extension", "triceps"],
    ["Hip Abduction Machine", "glutes"],
    ["Seated Calf Raise", "calves"],
    ["Cable Crunch", "core"],
    ["Pallof Press", "core"],
    ["Box Jump", "conditioning"],
  ];

  it("suggests the right movement for common custom exercises", () => {
    const wrong = COMMON.map(([name, want]) => ({ name, want, got: suggestMovement(name, "strength") })).filter((r) => r.got !== r.want);
    if (wrong.length) console.log("\nCommon names missed:", wrong);
    expect(wrong.length, JSON.stringify(wrong)).toBeLessThanOrEqual(2);
  });

  it("suggests nothing for names it can't place, and cardio only for cardio", () => {
    expect(suggestMovement("My thing", "strength")).toBeNull();
    expect(suggestMovement("", "strength")).toBeNull();
    expect(suggestMovement("Anything", "cardio")).toBe("cardio");
    expect(suggestMovement("Treadmill Running", "strength")).not.toBe("cardio");
  });
});

const custom = (over: Partial<Exercise>): Exercise => ({
  id: "c1",
  ownerId: "u1",
  slug: null,
  name: "Custom",
  kind: "strength",
  primaryMuscle: "chest",
  equipment: "barbell",
  weightIncrementKg: 2.5,
  archived: false,
  movement: null,
  ...over,
});

describe("what the AI knows about a custom exercise", () => {
  it("knows nothing without a movement", () => {
    expect(catalogEntry(custom({}))).toBeUndefined();
  });

  it("built-ins still come from the catalog by slug", () => {
    expect(catalogEntry(custom({ slug: "bench-press", ownerId: null }))).toBe(CATALOG["bench-press"]);
  });

  it("borrows the most cautious built-in with the same movement and equipment, made lighter", () => {
    // Gym squats: squat 1 and leg press 1.45 → 1 × caution.
    expect(customEntry(custom({ movement: "squat", equipment: "machine" }))!.anchor).toEqual({ lift: "squat", ratio: 1 * CUSTOM_CAUTION });
    // Dumbbell horizontal push: incline 0.37 and dumbbell bench 0.4 → 0.37 × caution.
    expect(customEntry(custom({ movement: "h_push", equipment: "dumbbell" }))!.anchor!.ratio).toBeCloseTo(0.37 * CUSTOM_CAUTION);
    // A machine chest press matches the barbell bench, not the per-dumbbell presses.
    expect(customEntry(custom({ movement: "h_push", equipment: "machine" }))!.anchor!.ratio).toBeCloseTo(1 * CUSTOM_CAUTION);
  });

  it("lets a gym exercise borrow a (lighter) dumbbell ratio, never the other way round", () => {
    // No gym biceps built-in: a cable curl borrows the dumbbell curl.
    expect(customEntry(custom({ movement: "biceps", equipment: "cable" }))!.anchor!.ratio).toBeCloseTo(0.2 * CUSTOM_CAUTION);
    // No dumbbell vertical pull: no guess rather than a barbell-sized one.
    expect(customEntry(custom({ movement: "v_pull", equipment: "dumbbell" }))!.anchor).toBeUndefined();
    // Bands: no kg guess at all.
    expect(customEntry(custom({ movement: "h_pull", equipment: "band" }))!.anchor).toBeUndefined();
  });

  it("handles every kind", () => {
    const reps = customEntry(custom({ kind: "bodyweight", movement: "v_pull", equipment: "bodyweight" }))!;
    expect(reps.reps!.new).toBeCloseTo(1 * CUSTOM_CAUTION); // pull-up and chin-up: 1 for new lifters
    expect(reps.femaleFactor).toBe(0.35);
    const hold = customEntry(custom({ kind: "timed", movement: "core", equipment: "none" }))!;
    expect(hold.seconds!.new).toBeCloseTo(15 * CUSTOM_CAUTION); // hollow hold is the shortest core hold
    expect(customEntry(custom({ kind: "cardio", movement: "cardio", equipment: "cardio machine" }))!.paceFactor).toBe(0);
    expect(customEntry(custom({ kind: "bodyweight", movement: "biceps", equipment: "bodyweight" }))!.reps).toBeUndefined();
  });

  it("marks accessory movements as isolation", () => {
    expect(customEntry(custom({ movement: "biceps", equipment: "dumbbell" }))!.compound).toBe(false);
    expect(customEntry(custom({ movement: "hinge", equipment: "barbell" }))!.compound).toBe(true);
  });
});
