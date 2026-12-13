import { describe, expect, it } from "vitest";
import { CATALOG, equipmentAllows } from "./catalog";
import { estimateExercise, priorEstimate, type CoachProfile } from "./estimator";
import { generateWorkout, nextDayType, splitFor, weekPlan, type TrainingSettings } from "./generator";
import { predictCompetitionLift, predictOneRepMax } from "./population";
import { adjustNext, roundLoad, suggestStart, targetFor } from "./prescribe";
import { fromDisplayWeight } from "../format";
import type { Exercise, Workout, WorkoutSet } from "../types";

/* ------------------------------------------------------------------ fixtures */

const ex = (slug: string, kind: Exercise["kind"], name = slug, inc = 2.5): Exercise => ({
  id: `id-${slug}`,
  ownerId: null,
  slug,
  name,
  kind,
  primaryMuscle: "chest",
  equipment: "barbell",
  weightIncrementKg: inc,
  archived: false,
});

const LIBRARY: Exercise[] = Object.entries(CATALOG).map(([slug, c]) =>
  ex(slug, c.reps ? "bodyweight" : c.seconds ? "timed" : c.pattern === "cardio" ? "cardio" : "strength", slug, c.needs === "dumbbells" ? 2 : 2.5),
);
const byslug = (s: string) => LIBRARY.find((e) => e.slug === s)!;

let n = 0;
const set = (weightKg: number | undefined, reps: number | undefined, extra: Partial<WorkoutSet> = {}): WorkoutSet => ({
  id: `s${n++}`,
  index: 0,
  type: "working",
  weightKg,
  reps,
  completed: true,
  ...extra,
});
const workout = (daysAgo: number, exerciseId: string, sets: WorkoutSet[], planDay?: string): Workout => {
  const t = Date.parse("2026-11-14T12:00:00Z") - daysAgo * 86_400_000;
  return {
    id: `w${n++}`,
    title: "W",
    planDay,
    startedAt: new Date(t).toISOString(),
    endedAt: new Date(t + 3_600_000).toISOString(),
    exercises: [{ id: `we${n++}`, exerciseId, sets }],
  };
};

const NOW = new Date("2026-11-14T12:00:00Z");
const MAN: CoachProfile = { sex: "male", age: 28, bodyweightKg: 80, experience: "1_to_3" };
const SETTINGS: TrainingSettings = { daysPerWeek: 3, sessionMinutes: 60, goal: "muscle", focus: [], equipment: "gym", avoid: [], planMode: "session" };

/* ------------------------------------------------------------------ population model */

describe("population model", () => {
  it("predicts sensible first-meet lifts", () => {
    const bench = predictCompetitionLift("bench", "male", 28, 80);
    expect(bench).toBeGreaterThan(90);
    expect(bench).toBeLessThan(160);
    expect(predictCompetitionLift("bench", "female", 28, 62)).toBeLessThan(bench);
  });
  it("heavier lifters are predicted stronger", () => {
    expect(predictCompetitionLift("squat", "male", 30, 100)).toBeGreaterThan(predictCompetitionLift("squat", "male", 30, 70));
  });
  it("'prefer not to say' sits between the two models", () => {
    const m = predictCompetitionLift("deadlift", "male", 30, 70);
    const f = predictCompetitionLift("deadlift", "female", 30, 70);
    const u = predictCompetitionLift("deadlift", "unspecified", 30, 70);
    expect(u).toBeGreaterThan(f);
    expect(u).toBeLessThan(m);
  });
  it("scales down for less experience", () => {
    expect(predictOneRepMax("bench", "male", "new", 28, 80)).toBeLessThan(predictOneRepMax("bench", "male", "over_3", 28, 80));
  });
});

/* ------------------------------------------------------------------ estimator */

describe("estimator", () => {
  const bench = byslug("bench-press");

  it("uses the profile when there is no history", () => {
    const e = estimateExercise(bench, [], MAN, NOW)!;
    expect(e.source).toBe("profile");
    expect(e.value).toBeCloseTo(priorEstimate(bench, MAN)!, 5);
  });

  it("moves towards real performance once sets are logged", () => {
    const prior = priorEstimate(bench, MAN)!;
    // Weaker than the profile predicts (~64 kg): 35 kg × 8 → ~46 kg e1RM
    const e = estimateExercise(bench, [workout(2, bench.id, [set(35, 8), set(35, 8)])], MAN, NOW)!;
    expect(e.value).toBeLessThan(prior * 0.85);
  });

  it("a weak profile guess never drags the estimate below what was actually lifted", () => {
    // Reported case: 67.5 kg × 8 on three sets, profile predicts much lower.
    const weak: CoachProfile = { sex: "female", age: 30, bodyweightKg: 60, experience: "new" };
    const e = estimateExercise(bench, [workout(2, bench.id, [set(67.5, 8), set(67.5, 8), set(67.5, 8)])], weak, NOW)!;
    expect(priorEstimate(bench, weak)!).toBeLessThan(60);
    expect(e.value).toBeGreaterThan(85); // 67.5 × 8 (+1 rep in reserve) ≈ 87.8 kg
    expect(e.source).toBe("history");
  });

  it("a strong profile guess still lifts estimates from light calibration sets", () => {
    const e = estimateExercise(bench, [workout(2, bench.id, [set(35, 8)])], MAN, NOW)!; // ~46 kg from a light set
    expect(e.value).toBeGreaterThan(47);
    expect(e.source).toBe("blend");
  });

  it("after 3+ sessions it is driven by history", () => {
    const ws = [3, 6, 9].map((d) => workout(d, bench.id, [set(60, 8), set(60, 8)]));
    expect(estimateExercise(bench, ws, MAN, NOW)!.source).toBe("history");
  });

  it("keeps the user's own rep count when it's close to the goal's", () => {
    const history = [workout(2, byslug("bench-press").id, [set(67.5, 8), set(67.5, 8), set(67.5, 8)])];
    const w = generateWorkout("full_a", { ...SETTINGS, goal: "general" }, MAN, LIBRARY, history, "kg", "2026-11-14");
    const b = w.exercises.find((p) => p.exercise.slug === "bench-press")!;
    expect(b.target.reps).toBe(8); // general fitness says 10; 8 is within ±2, so keep it
    expect(b.suggestion!.values.weightKg).toBe(70); // all sets hit → one step up from 67.5
  });

  it("'too easy' raises the estimate, 'too hard' lowers it", () => {
    const base = estimateExercise(bench, [workout(1, bench.id, [set(60, 8)])], { ...MAN, experience: "new" }, NOW)!.value;
    const easy = estimateExercise(bench, [workout(1, bench.id, [set(60, 8, { feel: 1 })])], { ...MAN, experience: "new" }, NOW)!.value;
    const hard = estimateExercise(bench, [workout(1, bench.id, [set(60, 8, { feel: -1 })])], { ...MAN, experience: "new" }, NOW)!.value;
    expect(easy).toBeGreaterThan(base);
    expect(hard).toBeLessThan(base);
  });

  it("eases off after a long break", () => {
    const recent = estimateExercise(bench, [workout(3, bench.id, [set(80, 5)])], MAN, NOW)!;
    const old = estimateExercise(bench, [workout(60, bench.id, [set(80, 5)])], MAN, NOW)!;
    expect(old.value).toBeLessThan(recent.value);
  });

  it("returns null for a custom exercise with no history", () => {
    expect(estimateExercise({ ...bench, id: "custom", slug: null }, [], MAN, NOW)).toBeNull();
  });
});

/* ------------------------------------------------------------------ prescriptions */

describe("prescriptions", () => {
  const bench = byslug("bench-press");
  const t = targetFor("muscle", bench, true, "1_to_3");

  it("rounds loads to real plates, in kg and lb", () => {
    expect(roundLoad(83.7, 2.5, "kg")).toBe(82.5);
    expect(roundLoad(61.3, 2.5, "lb") / 0.45359237).toBeCloseTo(135, 1); // 135.1 lb → 135 lb
    expect(roundLoad(61.2, 2.5, "lb") / 0.45359237).toBeCloseTo(130, 1); // 134.9 lb → never rounds up: 130 lb
    expect(roundLoad(9.5, 2, "lb") / 0.45359237).toBeCloseTo(20, 1); // dumbbells: 2.5 lb steps
  });

  it("double progression: all sets hit → one step up", () => {
    const est = estimateExercise(bench, [workout(3, bench.id, [set(80, 8), set(80, 8), set(80, 8)])], MAN, NOW)!;
    const s = suggestStart(bench, est, { ...t, reps: 8 }, "kg")!;
    expect(s.values.weightKg).toBe(82.5);
    expect(s.reason).toContain("so try 82.5 kg × 8");
  });

  it("two sessions of missed reps → lighter week", () => {
    const ws = [workout(3, bench.id, [set(90, 8), set(90, 5)]), workout(6, bench.id, [set(90, 8), set(90, 5)])];
    const est = estimateExercise(bench, ws, MAN, NOW)!;
    expect(est.missesInARow).toBe(2);
    const s = suggestStart(bench, est, { ...t, reps: 8 }, "kg")!;
    expect(s.values.weightKg).toBe(80); // 90 × 0.9 = 81 → 80
    expect(s.reason).toContain("lighter week");
  });

  it("a progressing lifter is never told to go below what they just lifted", () => {
    // Reported case: 50 kg × 8 two weeks ago, 67.5 kg × 8/8/7 today. The history average
    // (~80 kg e1RM) on its own would suggest ~60 kg × 8.
    const ws = [workout(1, bench.id, [set(67.5, 8), set(67.5, 8), set(67.5, 7)]), workout(15, bench.id, [set(50, 8), set(50, 8), set(50, 8)])];
    const est = estimateExercise(bench, ws, MAN, NOW)!;
    expect(est.missesInARow).toBe(0);
    const s = suggestStart(bench, est, { ...t, reps: 8 }, "kg")!;
    expect(s.values.weightKg).toBe(67.5);
    expect(s.reason).toContain("stay at 67.5 kg");
  });

  it("the floor also holds for fewer reps, but not after a long break", () => {
    const ws = [workout(1, bench.id, [set(67.5, 8), set(67.5, 7)]), workout(15, bench.id, [set(50, 8)])];
    expect(suggestStart(bench, estimateExercise(bench, ws, MAN, NOW)!, { ...t, reps: 6 }, "kg")!.values.weightKg!).toBeGreaterThanOrEqual(67.5);
    // 6 weeks off: the documented time-off decay may take it below the last session.
    const old = [workout(43, bench.id, [set(67.5, 8), set(67.5, 7)]), workout(57, bench.id, [set(50, 8)])];
    expect(suggestStart(bench, estimateExercise(bench, old, MAN, NOW)!, { ...t, reps: 8 }, "kg")!.values.weightKg!).toBeLessThan(67.5);
  });

  it("the floor survives rounding: off-step weights and dumbbells", () => {
    const db = { ...bench, id: "db", slug: null, weightIncrementKg: 2 }; // custom dumbbell exercise: history only, no profile guess
    for (const [e, w] of [[bench, 66], [db, 25]] as const) {
      const ws = [workout(1, e.id, [set(w, 8), set(w, 7)]), workout(15, e.id, [set(w * 0.75, 8)])];
      const s = suggestStart(e, estimateExercise(e, ws, MAN, NOW)!, { ...t, reps: 8 }, "kg")!;
      expect(s.values.weightKg).toBe(w); // not 65 / 24
      expect(s.reason).toContain(`stay at ${w} kg`);
    }
  });

  it("re-suggesting a weight logged in lb doesn't drop a plate", () => {
    // 145 lb is stored as 65.77 kg (2 decimals) = 144.998 lb, which must still round to 145.
    expect(roundLoad(fromDisplayWeight(145, "lb"), 2.5, "lb") / 0.45359237).toBeCloseTo(145, 1);
    expect(roundLoad(fromDisplayWeight(185, "lb"), 2.5, "lb") / 0.45359237).toBeCloseTo(185, 1);
  });

  it("one-set sessions read naturally, and a 0 increment still steps up", () => {
    const est = estimateExercise(bench, [workout(3, bench.id, [set(80, 8)])], MAN, NOW)!;
    const s = suggestStart(bench, est, { ...t, reps: 8 }, "kg")!;
    expect(s.reason).toContain("80 kg × 8 on your set last time");
    const noStep = { ...bench, weightIncrementKg: 0 };
    expect(suggestStart(noStep, estimateExercise(noStep, [workout(3, bench.id, [set(80, 8), set(80, 8)])], MAN, NOW)!, { ...t, reps: 8 }, "kg")!.values.weightKg).toBe(82.5);
    expect(adjustNext(noStep, { weightKg: 80, reps: 11 }, { ...t, reps: 8 }, "kg")!.values.weightKg).toBe(82.5);
  });

  it("cardio starting pace depends on the machine: cycling is faster per km, jump rope has none", () => {
    const run = priorEstimate(byslug("running"), MAN)!;
    const bike = priorEstimate(byslug("cycling"), MAN)!;
    expect(bike).toBeLessThan(run * 0.5); // ≥ 2× the speed
    expect(3600 / bike).toBeGreaterThan(20); // > 20 km/h
    expect(priorEstimate(byslug("jump-rope"), MAN)).toBeUndefined();
  });

  it("first session from the profile is deliberately light", () => {
    const est = estimateExercise(bench, [], MAN, NOW)!;
    const s = suggestStart(bench, est, { ...t, reps: 8 }, "kg")!;
    expect(s.values.weightKg!).toBeLessThan(est.value * 0.7);
    expect(s.reason).toContain("deliberately light");
  });

  describe("a new exercise guessed from the user's own logged lift", () => {
    const deadlift = byslug("deadlift");
    const hipThrust = byslug("hip-thrust");
    const withAnchors: CoachProfile = { ...MAN, experience: "new", anchorLifts: { deadlift, squat: byslug("squat"), bench } };
    const pulls = [workout(3, deadlift.id, [set(125, 5), set(125, 5)]), workout(7, deadlift.id, [set(122.5, 5), set(122.5, 5)])];
    const ten = { ...t, reps: 10 };

    it("uses the logged deadlift instead of the profile, still as a light first set", () => {
      const fromProfile = suggestStart(hipThrust, estimateExercise(hipThrust, pulls, { ...withAnchors, anchorLifts: undefined }, NOW)!, ten, "kg")!;
      const est = estimateExercise(hipThrust, pulls, withAnchors, NOW)!;
      const s = suggestStart(hipThrust, est, ten, "kg")!;
      expect(fromProfile.values.weightKg!).toBeLessThan(45); // the old, beginner-sized guess
      expect(s.values.weightKg!).toBeGreaterThanOrEqual(60);
      expect(s.values.weightKg!).toBeLessThanOrEqual(75);
      expect(est.source).toBe("profile"); // calibration rules still apply
      expect(s.reason).toContain("Worked out from your deadlift");
      expect(s.reason).toContain("deliberately light");
    });

    it("can also go lower than the profile when the logged lift is weaker", () => {
      const strongProfile: CoachProfile = { ...withAnchors, experience: "over_3" };
      const light = [workout(3, deadlift.id, [set(60, 5), set(60, 5)])];
      expect(estimateExercise(hipThrust, light, strongProfile, NOW)!.value).toBeLessThan(priorEstimate(hipThrust, strongProfile)!);
    });

    it("falls back to the profile when the anchor lift was never logged", () => {
      const est = estimateExercise(hipThrust, [], withAnchors, NOW)!;
      expect(est.value).toBeCloseTo(priorEstimate(hipThrust, withAnchors)!);
      expect(est.basedOn).toBeUndefined();
    });

    it("ignores the related lift once the exercise itself has history", () => {
      const own = [workout(2, hipThrust.id, [set(60, 10)]), ...pulls];
      const a = estimateExercise(hipThrust, own, withAnchors, NOW)!.value;
      const b = estimateExercise(hipThrust, own, { ...withAnchors, anchorLifts: undefined }, NOW)!.value;
      expect(a).toBeCloseTo(b);
    });
  });

  it("adapts the next set to how the last one went", () => {
    expect(adjustNext(bench, { weightKg: 80, reps: 11 }, { ...t, reps: 8 }, "kg")!.values.weightKg).toBe(82.5);
    expect(adjustNext(bench, { weightKg: 80, reps: 8, feel: -1 }, { ...t, reps: 8 }, "kg")!.values.weightKg!).toBeLessThan(80);
    expect(adjustNext(bench, { weightKg: 80, reps: 8 }, { ...t, reps: 8 }, "kg")!.values.weightKg).toBe(80);
  });
});

/* ------------------------------------------------------------------ generator */

describe("workout generator", () => {
  const gen = (s: Partial<TrainingSettings>, p: Partial<CoachProfile> = {}, history: Workout[] = []) =>
    generateWorkout("full_a", { ...SETTINGS, ...s }, { ...MAN, ...p }, LIBRARY, history, "kg", "2026-11-14");

  it("bodyweight-only users never get equipment exercises", () => {
    for (const day of ["full_a", "full_b", "upper", "lower", "push", "pull", "legs"] as const) {
      const w = generateWorkout(day, { ...SETTINGS, equipment: "bodyweight" }, MAN, LIBRARY, [], "kg", "2026-11-14");
      expect(w.exercises.length).toBeGreaterThan(0);
      for (const p of w.exercises) expect(equipmentAllows("bodyweight", CATALOG[p.exercise.slug!].needs)).toBe(true);
    }
  });

  it("dumbbell users get dumbbell/bodyweight exercises only", () => {
    const w = gen({ equipment: "dumbbells" });
    for (const p of w.exercises) expect(CATALOG[p.exercise.slug!].needs).not.toBe("gym");
  });

  it("respects the avoid list", () => {
    const w = gen({ avoid: [byslug("squat").id, byslug("leg-press").id] });
    expect(w.exercises.map((p) => p.exercise.slug)).not.toContain("squat");
  });

  it("shorter sessions get fewer exercises", () => {
    expect(gen({ sessionMinutes: 30 }).exercises.length).toBeLessThan(gen({ sessionMinutes: 75 }).exercises.length);
  });

  it("adds cardio for endurance / fat-loss goals", () => {
    expect(gen({ goal: "endurance" }).exercises.some((p) => p.exercise.kind === "cardio")).toBe(true);
    expect(gen({ goal: "muscle" }).exercises.some((p) => p.exercise.kind === "cardio")).toBe(false);
  });

  it("a focus area gets an extra exercise", () => {
    const count = (w: ReturnType<typeof gen>) => w.exercises.filter((p) => CATALOG[p.exercise.slug!].pattern === "h_push").length;
    expect(count(gen({ focus: ["chest"], sessionMinutes: 90 }))).toBeGreaterThan(count(gen({ focus: [], sessionMinutes: 90 })));
  });

  it("every exercise has a target and (with a catalogue entry) a suggestion with a reason", () => {
    for (const p of gen({}).exercises) {
      expect(p.target.sets).toBeGreaterThan(0);
      expect(p.suggestion?.reason.length).toBeGreaterThan(10);
    }
  });

  it("prefers exercises the user already knows", () => {
    const history = [workout(5, byslug("goblet-squat").id, [set(20, 10)])];
    const w = gen({ equipment: "dumbbells" }, {}, history);
    expect(w.exercises.map((p) => p.exercise.slug)).toContain("goblet-squat");
  });

  it("rotates through the split", () => {
    expect(splitFor(4)).toEqual(["upper", "lower"]);
    expect(nextDayType({ ...SETTINGS, daysPerWeek: 4 }, [])).toBe("upper");
    expect(nextDayType({ ...SETTINGS, daysPerWeek: 4 }, [workout(1, "x", [], "upper")])).toBe("lower");
    expect(nextDayType({ ...SETTINGS, daysPerWeek: 4 }, [workout(1, "x", [], "lower")])).toBe("upper");
  });

  describe("custom exercises", () => {
    const custom = (name: string, kind: Exercise["kind"], equipment: Exercise["equipment"], movement: Exercise["movement"]): Exercise => ({
      id: `custom-${name}`,
      ownerId: "u1",
      slug: null,
      name,
      kind,
      primaryMuscle: "chest",
      equipment,
      weightIncrementKg: 2.5,
      archived: false,
      movement,
    });
    const ids = (w: ReturnType<typeof gen>) => w.exercises.map((p) => p.exercise.id);

    it("are never scheduled without a movement, even when logged", () => {
      const mystery = custom("Mystery Lift", "strength", "machine", null);
      const history = [workout(3, mystery.id, [set(60, 8)])];
      for (const day of ["full_a", "full_b", "upper", "lower"] as const) {
        const w = generateWorkout(day, SETTINGS, MAN, [...LIBRARY, mystery], history, "kg", "2026-11-14");
        expect(w.exercises.map((p) => p.exercise.id)).not.toContain(mystery.id);
      }
    });

    it("a logged custom exercise with a movement is preferred, with a suggestion from its history", () => {
      const hack = custom("Hack Squat", "strength", "machine", "squat");
      const history = [workout(3, hack.id, [set(100, 8), set(100, 8), set(100, 8)])];
      const w = generateWorkout("full_a", SETTINGS, MAN, [...LIBRARY, hack], history, "kg", "2026-11-14");
      const p = w.exercises.find((x) => x.exercise.id === hack.id)!;
      expect(p).toBeDefined();
      expect(p.estimate?.source).toBe("history");
      expect(p.suggestion!.values.weightKg).toBeGreaterThanOrEqual(100);
    });

    it("an unlogged one fills a slot nothing else fits, with a cautious first guess", () => {
      // Only a custom cable curl can fill the biceps slot.
      const curl = custom("Cable Curl", "strength", "cable", "biceps");
      const library = [...LIBRARY.filter((e) => CATALOG[e.slug!].pattern !== "biceps"), curl];
      const w = generateWorkout("full_b", { ...SETTINGS, sessionMinutes: 90 }, MAN, library, [], "kg", "2026-11-14");
      const p = w.exercises.find((x) => x.exercise.id === curl.id)!;
      expect(p).toBeDefined();
      expect(p.estimate?.source).toBe("profile");
      // The built-in dumbbell curl would start at bench × 0.2; the custom one starts lighter.
      const builtIn = estimateExercise(byslug("bicep-curl"), [], MAN, NOW)!.value;
      expect(p.estimate!.value).toBeCloseTo(builtIn * 0.8);
    });

    it("an unlogged one ranks below the built-ins it competes with", () => {
      const press = custom("Machine Chest Press", "strength", "machine", "h_push");
      // Over many days, the built-in bench press should still lead the h_push main slot most of the time.
      let custom1st = 0;
      for (let d = 1; d <= 28; d++) {
        const date = `2026-11-${String(d).padStart(2, "0")}`;
        const w = generateWorkout("full_a", SETTINGS, MAN, [...LIBRARY, press], [], "kg", date);
        if (w.exercises[1]?.exercise.id === press.id) custom1st++;
      }
      expect(custom1st).toBeLessThan(14);
    });

    it("a custom goal exercise is scheduled", () => {
      const raise = custom("Cable Lateral Raise", "strength", "cable", "delts");
      const withGoal = generateWorkout("full_a", { ...SETTINGS, goalExerciseIds: [raise.id] }, MAN, [...LIBRARY, raise], [], "kg", "2026-11-14");
      expect(ids(withGoal)).toContain(raise.id);
      expect(withGoal.exercises.find((p) => p.exercise.id === raise.id)!.why).toBe("Working towards your goal");
    });

    it("respects the location's equipment", () => {
      const hack = custom("Hack Squat", "strength", "machine", "squat");
      const history = [workout(3, hack.id, [set(100, 8)])];
      const w = generateWorkout("full_a", { ...SETTINGS, equipment: "dumbbells" }, MAN, [...LIBRARY, hack], history, "kg", "2026-11-14");
      expect(ids(w)).not.toContain(hack.id);
    });
  });

  it("weekly plan has the right number of training days", () => {
    for (let d = 1; d <= 7; d++) expect(weekPlan("2026-11-09", d).filter((x) => x.dayType).length).toBe(d);
    expect(weekPlan("2026-11-09", 3).map((x) => x.dayType)).toEqual(["full_a", null, "full_b", null, "full_a", null, null]);
  });
});
