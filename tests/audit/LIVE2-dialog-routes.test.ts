// Audit 2026-12-09, second browser pass: LIVE2-1. The behaviour itself needs a browser and is pinned by
// e2e/entries.spec.ts ("over a reloaded /wallets/new or /wallets/<id>/edit…"); this keeps the routing that fixes it.
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const modalDir = path.resolve(import.meta.dirname, "../../src/app/(app)/@modal");

/** Every intercepting folder (`(.)…`, `(..)…`) under the slot, relative to it. */
function intercepted(dir = modalDir, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.name.startsWith("(.")) out.push(next);
    out.push(...intercepted(path.join(dir, entry.name), next));
  }
  return out;
}

describe("dialog routes", () => {
  it("LIVE2-1: only /transactions/new is intercepted; the wallet forms are pages with a null slot page", () => {
    // Next.js intercepts a route for any request that carries `Next-URL`. With the Add dialog open over a directly
    // loaded /wallets/new or /wallets/<id>/edit, the refresh behind it asked for that page with `Next-URL` set to its
    // own path and got the wallet dialog back; the Add dialog then became the full /transactions/new and lost what
    // was typed. A page that can sit behind the Add dialog must not be an intercepted route.
    expect(intercepted()).toEqual(["(.)transactions"]);
    expect(existsSync(path.join(modalDir, "(.)transactions/new/page.tsx"))).toBe(true);
    for (const route of ["wallets/new", "wallets/[id]/edit"]) {
      expect(existsSync(path.join(modalDir, route, "page.tsx")), route).toBe(true);
    }
  });
});
