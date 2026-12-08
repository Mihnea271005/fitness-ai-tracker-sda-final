"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser, signedInRecently } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export interface ProfilePatch {
  displayName?: string;
  unit?: "kg" | "lb";
  weeklyGoal?: number;
}

/** Updates the signed-in user's profile. Row level security also limits this to their own row. */
export async function updateProfile(patch: ProfilePatch): Promise<{ error?: string }> {
  const user = await getCurrentUser();
  const update: Record<string, unknown> = {};

  if (patch.displayName !== undefined) {
    const name = String(patch.displayName).trim().slice(0, 60);
    if (!name) return { error: "Your name can't be empty." };
    update.display_name = name;
  }
  if (patch.unit !== undefined) {
    if (patch.unit !== "kg" && patch.unit !== "lb") return { error: "Unknown unit." };
    update.unit = patch.unit;
  }
  if (patch.weeklyGoal !== undefined) {
    const g = Math.round(Number(patch.weeklyGoal));
    if (!(g >= 1 && g <= 7)) return { error: "Weekly goal must be between 1 and 7." };
    update.weekly_goal = g;
  }
  if (!Object.keys(update).length) return {};

  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update(update).eq("id", user.id);
  if (error) return { error: "Couldn't save your settings. Please try again." };
  revalidatePath("/", "layout");
  return {};
}

/** Deletes the account and all its data. The client clears this device's copies, then leaves. */
export async function deleteAccount(): Promise<{ error?: string; ok?: true }> {
  await getCurrentUser();
  // A borrowed unlocked phone or a stolen cookie shouldn't be enough to wipe someone's account.
  if (!(await signedInRecently())) return { error: "For your security, sign out and back in, then delete your account within 10 minutes." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_my_account");
  if (error) {
    console.error("[settings] delete_my_account failed:", error.message);
    return { error: "Couldn't delete your account. Please try again." };
  }
  await supabase.auth.signOut();
  return { ok: true };
}
