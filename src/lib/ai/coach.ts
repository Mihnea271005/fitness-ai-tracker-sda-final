// Glue between the stored profile and the AI: fills in sensible defaults for
// anything the user skipped in the questionnaire.

import type { CoachProfile } from "./estimator";
import type { TrainingSettings } from "./generator";
import type { GoalStatus } from "./goals";
import type { Anchor } from "./catalog";
import type { BodyMeasurement, EquipmentAccess, Exercise, Profile } from "../types";

/** Locations in the order they're offered: the best-equipped first. */
export function locationsOf(p: Profile): EquipmentAccess[] {
  const order: EquipmentAccess[] = ["gym", "dumbbells", "bodyweight"];
  const chosen = order.filter((l) => p.locations.includes(l));
  return chosen.length ? chosen : ["gym"];
}

/** Built-in exercise for each lift the strength ratios are measured against. */
const ANCHOR_SLUGS: Record<Anchor, string> = { squat: "squat", bench: "bench-press", deadlift: "deadlift" };

export function coachProfile(p: Profile, measurements: BodyMeasurement[], now = new Date(), exercises: Iterable<Exercise> = []): CoachProfile {
  const latestWeight = measurements.find((m) => m.weightKg !== undefined)?.weightKg;
  const anchorLifts: Partial<Record<Anchor, Exercise>> = {};
  for (const ex of exercises) {
    if (ex.ownerId !== null) continue;
    for (const lift of Object.keys(ANCHOR_SLUGS) as Anchor[]) if (ex.slug === ANCHOR_SLUGS[lift]) anchorLifts[lift] = ex;
  }
  return {
    sex: p.sex,
    age: p.birthYear ? now.getUTCFullYear() - p.birthYear : undefined,
    bodyweightKg: latestWeight,
    experience: p.experience ?? "under_1",
    anchorLifts,
  };
}

export function trainingSettings(p: Profile, location?: EquipmentAccess, goals: GoalStatus[] = []): TrainingSettings {
  const open = goals.filter((g) => !g.achievedAt);
  const body = open.find((g) => g.goal.kind === "body_weight");
  return {
    goalExerciseIds: open.flatMap((g) => (g.goal.exerciseId ? [g.goal.exerciseId] : [])),
    bodyWeightGoal: body ? (body.higherIsBetter ? "gain" : "lose") : undefined,
    daysPerWeek: p.daysPerWeek ?? 3,
    sessionMinutes: p.sessionMinutes ?? 60,
    goal: p.goal ?? "general",
    focus: p.focus,
    equipment: location ?? locationsOf(p)[0],
    avoid: p.avoidExercises,
    planMode: p.planMode,
  };
}
