"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { EQUIPMENT, KINDS, MOVEMENTS, MUSCLES, type Equipment, type ExerciseKind, type Movement, type Muscle } from "@/lib/types";

export interface ExerciseFormState {
  error?: string;
  /** form fields to mark as wrong */
  fields?: string[];
}

function readForm(form: FormData) {
  const name = String(form.get("name") ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  const kind = String(form.get("kind") ?? "") as ExerciseKind;
  const primary_muscle = String(form.get("muscle") ?? "") as Muscle;
  const equipment = String(form.get("equipment") ?? "") as Equipment;
  if (!name) return { error: "Give the exercise a name.", fields: ["name"] };
  if (!KINDS.includes(kind)) return { error: "Choose a type." };
  // The smallest load step the AI adds when it suggests going heavier: 0 would mean "never heavier".
  const rawInc = String(form.get("increment") ?? "").trim().replace(",", ".");
  const inc = rawInc === "" ? 2.5 : Number(rawInc);
  if (kind !== "cardio" && !(Number.isFinite(inc) && inc >= 0.25 && inc <= 50)) return { error: "Weight increment must be a number between 0.25 and 50 kg.", fields: ["increment"] };
  const weight_increment_kg = kind === "cardio" ? 0 : Math.round(inc * 100) / 100;
  if (!MUSCLES.includes(primary_muscle)) return { error: "Choose the main muscle." };
  if (!EQUIPMENT.includes(equipment)) return { error: "Choose the equipment." };
  // Optional: how the AI coach treats the exercise. Empty = "Not sure" (the AI leaves it out).
  const rawMovement = String(form.get("movement") ?? "");
  const movement: Movement | null = kind === "cardio" ? "cardio" : rawMovement === "" ? null : (rawMovement as Movement);
  if (movement !== null && (!MOVEMENTS.includes(movement) || (movement === "cardio") !== (kind === "cardio"))) return { error: "Choose a movement from the list, or \"Not sure\"." };
  return { values: { name, kind, primary_muscle, equipment, weight_increment_kg, movement } };
}

const duplicate = (code?: string) => code === "23505";

/** The movement column doesn't exist yet: migration 0008 hasn't been run (PostgREST's and Postgres's codes). */
const noMovementColumn = (code?: string) => code === "PGRST204" || code === "42703";
const NEEDS_MIGRATION = 'Saving a movement needs a database update that hasn\'t been run yet. Choose "Not sure" for now.';

/**
 * Runs a write, and if the database doesn't have the movement column yet, runs it again without it.
 * That's only safe when nothing is lost: no movement chosen, or cardio (which the type already says).
 */
async function withoutMissingMovement<T extends { error: { code?: string } | null }>(values: { movement: Movement | null }, write: (v: object) => PromiseLike<T>): Promise<T | "needs-migration"> {
  const first = await write(values);
  if (!first.error || !noMovementColumn(first.error.code)) return first;
  if (values.movement !== null && values.movement !== "cardio") return "needs-migration";
  const { movement: _movement, ...rest } = values;
  void _movement;
  return write(rest);
}

/** A custom exercise can't share a built-in's name (two "Bench Press" rows would be confusing). */
async function clashesWithBuiltIn(supabase: Awaited<ReturnType<typeof createClient>>, name: string): Promise<boolean | "error"> {
  // Escape LIKE wildcards (PostgREST also reads * as %): exact, case-insensitive match.
  const pattern = name.replace(/[\\%_*]/g, (c) => `\\${c}`);
  const { data, error } = await supabase.from("exercises").select("id").is("owner_id", null).ilike("name", pattern).limit(1);
  if (error) return "error"; // a failed check isn't "no clash"
  return !!data?.length;
}
async function nameProblem(supabase: Awaited<ReturnType<typeof createClient>>, name: string) {
  const clash = await clashesWithBuiltIn(supabase, name);
  return clash === "error" ? "Couldn't save the exercise." : clash ? BUILT_IN_CLASH : null;
}
const BUILT_IN_CLASH = "There's already a built-in exercise with that name. Use it, or pick a different name.";

export async function createExercise(_prev: ExerciseFormState, form: FormData): Promise<ExerciseFormState> {
  await getCurrentUser();
  const parsed = readForm(form);
  if (!parsed.values) return { error: parsed.error, fields: parsed.fields };
  const supabase = await createClient();
  const problem = await nameProblem(supabase, parsed.values.name);
  if (problem) return { error: problem, fields: problem === BUILT_IN_CLASH ? ["name"] : undefined };
  const result = await withoutMissingMovement(parsed.values, (v) => supabase.from("exercises").insert(v).select("id").single());
  if (result === "needs-migration") return { error: NEEDS_MIGRATION, fields: ["movement"] };
  const { data, error } = result;
  if (error) return duplicate(error.code) ? { error: "You already have an exercise with that name.", fields: ["name"] } : { error: "Couldn't save the exercise." };
  revalidatePath("/", "layout");
  redirect(`/exercises/${data.id}`);
}

export async function updateExercise(id: string, _prev: ExerciseFormState, form: FormData): Promise<ExerciseFormState> {
  const user = await getCurrentUser();
  const parsed = readForm(form);
  if (!parsed.values) return { error: parsed.error, fields: parsed.fields };
  const { kind: _kind, ...changes } = parsed.values; // the type can't change once created
  void _kind;
  const supabase = await createClient();
  const problem = await nameProblem(supabase, changes.name);
  if (problem) return { error: problem, fields: problem === BUILT_IN_CLASH ? ["name"] : undefined };
  const result = await withoutMissingMovement(changes, (v) => supabase.from("exercises").update(v).eq("id", id).eq("owner_id", user.id).select("id"));
  if (result === "needs-migration") return { error: NEEDS_MIGRATION, fields: ["movement"] };
  const { data, error } = result;
  if (error) return duplicate(error.code) ? { error: "You already have an exercise with that name.", fields: ["name"] } : { error: "Couldn't save the exercise." };
  if (!data?.length) return { error: "You can only edit your own exercises." };
  revalidatePath("/", "layout");
  redirect(`/exercises/${id}`);
}

/** Deletes a custom exercise; if it's used in workouts or routines, archives it instead so history keeps its name. */
export async function deleteExercise(id: string): Promise<{ error?: string }> {
  const user = await getCurrentUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("exercises").delete().eq("id", id).eq("owner_id", user.id).select("id");
  if (error?.code === "23503") {
    const { error: archiveError } = await supabase.from("exercises").update({ archived: true }).eq("id", id).eq("owner_id", user.id);
    if (archiveError) return { error: "Couldn't remove the exercise." };
  } else if (error) {
    return { error: "Couldn't remove the exercise." };
  } else if (!data?.length) {
    return { error: "You can only remove your own exercises." };
  }
  revalidatePath("/", "layout");
  redirect("/exercises");
}
