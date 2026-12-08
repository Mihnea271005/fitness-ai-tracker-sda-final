import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hasSupabaseEnv, secureCookies, supabaseEnv } from "./env";

const APP_PATHS = ["/home", "/workout", "/history", "/exercises", "/progress", "/settings", "/update-password", "/routines", "/body", "/export", "/onboarding", "/plan", "/achievements", "/share"];
const AUTH_PATHS = ["/login", "/signup", "/forgot-password"];

const DETAIL_PAGE = /^\/(history|exercises|routines)\/([^/]+)(\/edit)?\/?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const matches = (path: string, list: string[]) => list.some((p) => path === p || path.startsWith(p + "/"));

/**
 * Runs before every page request: refreshes the Supabase session cookie and
 * sends signed-out users to /login (and signed-in users away from the auth pages).
 */
export async function updateSession(request: NextRequest) {
  if (!hasSupabaseEnv()) return NextResponse.next({ request }); // pages show a setup error instead

  let response = NextResponse.next({ request });
  let sessionHeaders: Record<string, string> = {}; // cache headers Supabase sets with a refreshed session
  const { url, key } = supabaseEnv();
  const supabase = createServerClient(url, key, {
    cookieOptions: { secure: secureCookies() },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([k, v]) => response.headers.set(k, v));
        sessionHeaders = headers;
      },
    },
  });

  // Don't put code between createServerClient and getClaims(): it refreshes the session.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;

  const redirectTo = (pathname: string, params?: Record<string, string>) => {
    const target = request.nextUrl.clone();
    target.pathname = pathname;
    target.search = "";
    for (const [k, v] of Object.entries(params ?? {})) target.searchParams.set(k, v);
    const r = NextResponse.redirect(target);
    response.cookies.getAll().forEach((c) => r.cookies.set(c)); // keep refreshed cookies
    return r;
  };

  if (!signedIn && matches(path, APP_PATHS)) return redirectTo("/login", { next: path + request.nextUrl.search });
  if (signedIn && (path === "/" || matches(path, AUTH_PATHS))) return redirectTo("/home");

  // Detail pages stream, so their own notFound() can't change the status from 200 any more.
  // An id that isn't a UUID can never exist: answer those with a real 404 here.
  const detail = DETAIL_PAGE.exec(path);
  if (detail && detail[2] !== "new" && !UUID.test(detail[2])) {
    const missing = request.nextUrl.clone();
    missing.pathname = "/_missing"; // no such route: renders app/not-found.tsx with status 404
    const r = NextResponse.rewrite(missing, { request }); // { request }: the render sees refreshed cookies
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    Object.entries(sessionHeaders).forEach(([k, v]) => r.headers.set(k, v));
    return r;
  }

  return response;
}
