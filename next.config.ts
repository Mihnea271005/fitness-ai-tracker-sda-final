import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// Let phones/tablets on the same network use the dev server via this computer's LAN IP
// (Next.js blocks dev assets for any hostname other than localhost by default).
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal)
  .map((i) => i!.address);

const isDev = process.env.NODE_ENV === "development";
// HTTPS-only rules (HSTS, upgrading requests to https) only when the site really runs on https.
// On a plain-http run (`npm start` opened from a phone at http://<LAN address>) they'd break
// loading. Read at build time: set SITE_URL before `npm run build`.
const httpsSite = (process.env.SITE_URL ?? "").trim().startsWith("https://");

// Where the browser may be sent after submitting a form: this site, plus Supabase and Google
// for "Continue with Google" (some browsers check every redirect after a form post).
const supabaseOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
  } catch {
    return "";
  }
})();

// No nonces: Partial Prefetching serves a static shell, which can't carry a per-request
// nonce (see node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md).
// So inline scripts stay allowed, but scripts from any other site, plugins, <base> tricks
// and framing by other sites are blocked.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${supabaseOrigin} https://accounts.google.com`.trim(),
  "frame-ancestors 'none'",
  ...(httpsSite ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(httpsSite ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  allowedDevOrigins: lanAddresses,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
