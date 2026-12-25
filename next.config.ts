import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

/**
 * Hosts allowed to load the dev server's own scripts (development only; ignored by `next build` / `next start`).
 * Next.js blocks them for any host other than `localhost`, and a page opened as http://<LAN address>:3000 then
 * renders but never hydrates: buttons and forms stay dead. Allow this machine's own addresses — the "Network"
 * URL `next dev` prints — plus anything listed in ALLOWED_DEV_ORIGINS (comma-separated hostnames, e.g. a tunnel
 * or `*.lan`; see .env.example).
 */
function devOrigins(): string[] {
  const own = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
  const extra = (process.env.ALLOWED_DEV_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...own, ...extra])];
}

const nextConfig: NextConfig = {
  allowedDevOrigins: devOrigins(),
  // Cache Components is intentionally OFF: every page in this app renders per-user data from
  // the session cookie, so classic dynamic rendering keeps pages and Server Actions simple
  // (no mandatory <Suspense> around cookie reads). See docs/SPEC.md "Stack".
  // Self-hosting: `next build` emits .next/standalone/server.js (see docs/SPEC.md "Deployment").
  output: "standalone",
  // Migrations are read from disk at runtime; ship them inside the standalone output too, with the administrator's
  // password reset script (it imports `pg`, which the standalone output holds because of serverExternalPackages).
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*", "./scripts/reset-password.mjs"] },
  serverExternalPackages: ["pg"],
  // The app serves no optimised images, so the image optimiser is switched off.
  images: { unoptimized: true },
  experimental: {
    // Upgrades come from Dependabot, a week after a release at the earliest (docs/DECISIONS.md). With the default, a
    // coding agent's `next dev` / `next build` asks npm for advisories and may stop with upgrade instructions, and
    // `next dev` writes a block into AGENTS.md telling agents to follow them.
    agentUpgrade: false,
    serverActions: {
      // Import uploads (/data) are capped by the app itself (src/server/import.ts): 5 MB, or 64 MB for a single
      // backup; this leaves room for the multipart overhead. Next's default is 1 MB. A reverse proxy in front needs
      // a matching limit. Keep equal to IMPORT_MAX_REQUEST_BYTES (src/lib/constants.ts): src/proxy.ts refuses
      // larger /data uploads with the app's own message first (Next's own refusal reaches the browser as a generic
      // error). This limit is global: src/proxy.ts holds every other Server Action / form post that declares its
      // Content-Length to ACTION_MAX_REQUEST_BYTES (1 MB, Next's default), the sign-in and register forms included.
      bodySizeLimit: "65mb",
    },
    // With a proxy (src/proxy.ts), Next.js buffers each request body and silently cuts it at this size (default
    // 10 MB), so a larger import upload would arrive truncated. Keep equal to bodySizeLimit.
    proxyClientMaxBodySize: "65mb",
  },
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
