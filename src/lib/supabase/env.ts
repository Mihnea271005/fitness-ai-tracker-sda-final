export function supabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase isn't configured. Copy .env.example to .env.local and set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, then restart the dev server.",
    );
  }
  return { url, key };
}

/**
 * Session cookies get the Secure flag (sent over HTTPS only) when the site's main address
 * in SITE_URL is https. Not on the dev server or a plain-http test run, where the browser
 * would drop them and sign-in would silently fail.
 */
export function secureCookies() {
  return process.env.NODE_ENV === "production" && (process.env.SITE_URL ?? "").trim().startsWith("https://");
}

export function hasSupabaseEnv() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
