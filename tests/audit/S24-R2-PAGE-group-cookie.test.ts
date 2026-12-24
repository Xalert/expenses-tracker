// Sweep 2026-12-24, round 2, area PAGE. The cookie jar does what Chromium, Firefox and WebKit do with one host that is open
// as https:// (a proxy) and as http:// (the app's port): a plain-HTTP request does not carry a `Secure` cookie, and its
// answer can neither replace nor delete it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({ https: false, jar: new Map<string, { value: string; secure: boolean }>() }));

vi.mock("next/headers", () => {
  const locked = (name: string) => !browser.https && browser.jar.get(name)?.secure === true;
  return {
    cookies: async () => ({
      get: (name: string) => (browser.jar.has(name) && !locked(name) ? { name, value: browser.jar.get(name)!.value } : undefined),
      set: (name: string, value: string, { secure = false }: { secure?: boolean }) => {
        if (!locked(name) && (browser.https || !secure)) browser.jar.set(name, { value, secure });
      },
      delete: (name: string) => {
        if (!locked(name)) browser.jar.delete(name);
      },
    }),
    headers: async () => new Headers(browser.https ? { "x-forwarded-proto": "https" } : {}),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

import type { DB } from "@/db";
import { createSession } from "@/lib/auth";
import { getGroupScope } from "@/lib/group-scope";
import { createWalletGroup } from "@/server/wallet-groups";
import { makeUser, useFreshDb } from "../helpers";

const { selectGroupAction } = await import("@/app/(app)/actions");

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
  browser.jar.clear();
});

describe("S24-R2-PAGE: the group switcher over plain HTTP", () => {
  it("R2-PAGE-7: a group chosen over HTTPS with the version before the fix does not stop a choice over plain HTTP", async () => {
    const { id: business } = await createWalletGroup(user.id, { name: "Business" });
    const { id: travel } = await createWalletGroup(user.id, { name: "Travel" });
    // What the version before wrote over HTTPS: `Secure`, kept for a year.
    browser.jar.set("et_group", { value: String(business), secure: true });
    browser.https = false;
    await createSession(user.id);
    const form = new FormData();
    form.set("groupId", String(travel));
    await expect(selectGroupAction(form)).rejects.toThrow("redirect /");
    expect((await getGroupScope()).selected?.id).toBe(travel);
  });
});
