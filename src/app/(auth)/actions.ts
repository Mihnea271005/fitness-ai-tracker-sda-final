"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signedInRecently } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const REAUTH_PASSWORD = "For your security, changing your password needs a recent sign-in. Request a new reset link, or sign out and back in, then try again.";

export interface AuthState {
  error?: string;
  message?: string;
  /** form fields to mark as wrong */
  fields?: string[];
  /** echo back what the user typed so the form keeps it after an error */
  values?: { name?: string; email?: string };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The addresses this app runs at, from SITE_URL (comma-separated; the first is the main one). */
function siteUrls(): string[] {
  return (process.env.SITE_URL ?? "")
    .split(",")
    .map((u) => {
      try {
        return new URL(u.trim()).origin;
      } catch {
        return "";
      }
    })
    .filter(Boolean);
}

/**
 * The address to put into email and Google sign-in links, or null if there's none we trust.
 * Never just the request's own Origin/Host headers: a script can send any value there, and
 * would get a password-reset link that points at its own site. So the request's address is
 * used only if it's listed in SITE_URL (or is localhost on the dev server); otherwise the
 * main SITE_URL.
 */
async function siteOrigin(): Promise<string | null> {
  const h = await headers();
  const requested = h.get("origin") ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const allowed = siteUrls();
  if (allowed.includes(requested)) return requested;
  if (process.env.NODE_ENV === "development" && /^http:\/\/localhost(:\d+)?$/.test(requested)) return requested;
  return allowed[0] ?? null;
}

/**
 * Supabase's firewall answers any auth request whose redirect URL points at a raw IP
 * (e.g. a Tailscale or LAN address like http://100.x.y.z:3000) with a 403 HTML page. Open the
 * app by name instead (localhost, or a MagicDNS / LAN hostname).
 */
function isIpOrigin(origin: string) {
  try {
    const host = new URL(origin).hostname;
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[");
  } catch {
    return false;
  }
}
const IP_HINT = "Open the app by name (like localhost) instead of by IP address to use this.";
const ORIGIN_HINT = "This address isn't set up for sign-in links yet. Add it to SITE_URL in .env.local.";

/** Only allow same-site relative paths, so ?next= can't redirect off-site. */
function safeNext(next: FormDataEntryValue | null) {
  const v = typeof next === "string" ? next : "";
  return v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/home";
}

function str(form: FormData, key: string) {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return "That email and password don't match. Check them and try again.";
  if (m.includes("email not confirmed")) return "Please confirm your email first. We sent you a link when you signed up.";
  if (m.includes("password should be") || m.includes("weak password")) return "Choose a stronger password: at least 8 characters, mixing letters and numbers.";
  if (m.includes("rate limit") || m.includes("too many")) return "Too many attempts. Wait a minute and try again.";
  if (m.includes("provider is not enabled")) return "Google sign-in isn't switched on for this project yet.";
  // Supabase's built-in email service only delivers to the project's team members, with a low hourly cap.
  if (m.includes("not authorized") || m.includes("error sending") || m.includes("sending confirmation") || m.includes("sending recovery"))
    return "We couldn't send an email to this address. Try Continue with Google instead.";
  if (m.includes("signups not allowed") || m.includes("signup is disabled")) return "New sign-ups are turned off right now.";
  if (m.includes("database error")) return "We couldn't create your account right now. Please try again in a moment.";
  if (m.includes("not valid json")) return "The sign-in service didn't respond properly. Please try again in a moment.";
  // Unknown: keep the screen generic, but leave the real reason in the server log.
  console.error("[auth] Unhandled Supabase auth error:", message);
  return "Something went wrong. Please try again.";
}

export async function signIn(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = str(form, "email");
  const password = typeof form.get("password") === "string" ? (form.get("password") as string) : "";
  if (!EMAIL_RE.test(email) || !password) return { error: "Enter your email and password.", fields: [...(EMAIL_RE.test(email) ? [] : ["email"]), ...(password ? [] : ["password"])], values: { email } };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  // Wrong email or password: Supabase doesn't say which (on purpose), so mark both.
  if (error) return { error: friendly(error.message), fields: /invalid login credentials/i.test(error.message) ? ["email", "password"] : undefined, values: { email } };
  redirect(safeNext(form.get("next")));
}

const CHECK_EMAIL = (email: string) =>
  `If ${email} is new here, we sent it a link: open it on this device to finish signing up. Already have an account? Log in or reset your password instead.`;

export async function signUp(_prev: AuthState, form: FormData): Promise<AuthState> {
  const name = str(form, "name").slice(0, 60);
  const email = str(form, "email");
  const password = typeof form.get("password") === "string" ? (form.get("password") as string) : "";
  const values = { name, email };
  if (!name) return { error: "Enter your name.", fields: ["name"], values };
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address.", fields: ["email"], values };
  if (password.length < 8) return { error: "Your password needs at least 8 characters.", fields: ["password"], values };

  const supabase = await createClient();
  const origin = await siteOrigin();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // With no trusted origin, or a raw-IP one (which would get the request blocked, see isIpOrigin),
    // leave it out: Supabase then uses the project's Site URL. Only used if confirmation emails are on.
    options: { data: { display_name: name }, ...(!origin || isIpOrigin(origin) ? {} : { emailRedirectTo: `${origin}/auth/callback?next=/onboarding` }) },
  });
  // Same answer as a new sign-up, so the form can't be used to find out who has an account.
  // (With email confirmation switched on, Supabase itself already answers this way.)
  if (error && (error.code === "user_already_exists" || /already (been )?registered/i.test(error.message))) return { message: CHECK_EMAIL(email) };
  if (error) {
    console.error(`[auth] signUp failed (status ${error.status ?? "?"}, code ${error.code ?? "?"}): ${error.message}`);
    return { error: friendly(error.message), values };
  }
  if (data.session) redirect("/onboarding"); // email confirmation is turned off in Supabase
  return { message: CHECK_EMAIL(email) };
}

export async function signInWithGoogle(form: FormData) {
  const origin = await siteOrigin();
  if (!origin) redirect("/login?error=origin");
  // Google has to send the user back to this address, which can't be a raw IP (see isIpOrigin).
  if (isIpOrigin(origin)) redirect("/login?error=ip");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(safeNext(form.get("next")))}` },
  });
  if (error || !data.url) redirect(`/login?error=${/provider is not enabled/i.test(error?.message ?? "") ? "google-off" : "google"}`);
  redirect(data.url);
}

export async function requestPasswordReset(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = str(form, "email");
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email address.", fields: ["email"], values: { email } };
  const origin = await siteOrigin();
  if (!origin) return { error: ORIGIN_HINT, values: { email } };
  // The reset link must lead back to this address, which can't be a raw IP (see isIpOrigin).
  if (isIpOrigin(origin)) return { error: IP_HINT, values: { email } };
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=/update-password`,
  });
  // Same message whether or not the account exists, so the form can't be used to probe emails.
  if (error && /rate limit|too many/i.test(error.message)) return { error: friendly(error.message), values: { email } };
  return { message: "If an account exists for that email, a reset link is on its way." };
}

export async function updatePassword(_prev: AuthState, form: FormData): Promise<AuthState> {
  const password = typeof form.get("password") === "string" ? (form.get("password") as string) : "";
  const confirm = typeof form.get("confirm") === "string" ? (form.get("confirm") as string) : "";
  if (password.length < 8) return { error: "Your password needs at least 8 characters.", fields: ["password"] };
  if (password !== confirm) return { error: "The two passwords don't match.", fields: ["confirm"] };
  // Someone holding an unlocked phone shouldn't be able to lock the owner out. A reset link
  // counts as a fresh sign-in, so the normal "forgot password" flow still works.
  if (!(await signedInRecently())) return { error: REAUTH_PASSWORD };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: friendly(error.message) };
  redirect("/home");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
