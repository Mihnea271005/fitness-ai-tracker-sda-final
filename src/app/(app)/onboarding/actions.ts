"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getExerciseMap, getTimeZone } from "@/lib/data";
import { fromDisplayWeight, localYmd } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { checkAboutYou, type AboutYouField } from "@/lib/limits";

export interface OnboardingState {
  error?: string;
  /** fields to mark as wrong */
  fields?: AboutYouField[];
}

/** null = left empty, NaN = not a number (so the check can say so instead of ignoring it). */
const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim().replace(",", ".");
  return s === "" ? null : Number(s);
};

const pick = <T extends string>(v: FormDataEntryValue | null, allowed: readonly T[]): T | null => (allowed.includes(v as T) ? (v as T) : null);
const int = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").trim());
  return String(v ?? "").trim() !== "" && Number.isFinite(n) ? Math.round(n) : null;
};

export async function saveTrainingProfile(_prev: OnboardingState, form: FormData): Promise<OnboardingState> {
  const user = await getCurrentUser();

  const birthYear = num(form.get("birthYear"));
  const heightRaw = num(form.get("height"));
  const weightRaw = num(form.get("weight"));
  const weightKg = weightRaw === null ? null : fromDisplayWeight(weightRaw, user.unit);
  const problems = checkAboutYou({ birthYear, heightCm: heightRaw, weightKg }, user.unit, new Date().getFullYear());
  if (problems.messages.length) return { error: problems.messages.join(" "), fields: problems.fields };
  const height = heightRaw === null ? null : Math.round(heightRaw);
  const days = int(form.get("days"));
  const minutes = int(form.get("minutes"));

  const visible = await getExerciseMap();
  const avoid = form
    .getAll("avoid")
    .map(String)
    .filter((id) => visible.has(id))
    .slice(0, 100);
  const focus = form
    .getAll("focus")
    .map(String)
    .filter((f) => ["chest", "back", "shoulders", "arms", "legs", "glutes", "core"].includes(f));

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      sex: pick(form.get("sex"), ["male", "female", "unspecified"] as const) ?? "unspecified",
      birth_year: birthYear,
      height_cm: height,
      experience: pick(form.get("experience"), ["new", "under_1", "1_to_3", "over_3"] as const),
      days_per_week: days !== null ? Math.min(Math.max(days, 1), 7) : null,
      // The weekly workout goal on Home follows the training days they just chose.
      ...(days !== null ? { weekly_goal: Math.min(Math.max(days, 1), 7) } : {}),
      session_minutes: minutes !== null ? Math.min(Math.max(minutes, 15), 180) : null,
      goal: pick(form.get("goal"), ["strength", "muscle", "general", "endurance", "fat_loss"] as const),
      focus,
      locations: form
        .getAll("locations")
        .map(String)
        .filter((l) => ["gym", "dumbbells", "bodyweight"].includes(l)),
      avoid_exercises: avoid,
      plan_mode: pick(form.get("planMode"), ["session", "weekly"] as const) ?? "session",
      onboarded_at: new Date().toISOString(),
    })
    .eq("id", user.id);
  if (error) return { error: "Couldn't save your training profile. Please try again." };

  if (weightKg !== null) {
    const today = localYmd(new Date(), await getTimeZone());
    const { error: weightError } = await supabase.from("body_measurements").upsert({ measured_on: today, weight_kg: weightKg }, { onConflict: "user_id,measured_on" });
    if (weightError) return { error: "Your profile is saved, but your body weight wasn't. Add it on the Body page." };
  }

  revalidatePath("/", "layout");
  redirect("/home");
}
