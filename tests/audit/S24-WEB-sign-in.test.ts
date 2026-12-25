// Sweep 2026-12-24, area WEB: sessions. The cookie jar below does what Chromium, Firefox and WebKit do with one host that
// is open as https:// (a proxy) and as http:// (the app's port), COOKIE_SECURE=auto: a plain-HTTP request does not carry
// a `Secure` cookie, and its answer can neither replace nor delete it.
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({ https: false, jar: new Map<string, { value: string; secure: boolean }>() }));
const hook = vi.hoisted(() => ({ afterPasswordCheck: async () => {} }));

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
vi.mock("@/server/users", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/users")>();
  // The first statement of a sign-in after its password was checked.
  const adoptTimeZoneIfUnset = async (...args: Parameters<typeof real.adoptTimeZoneIfUnset>) => {
    await hook.afterPasswordCheck();
    return real.adoptTimeZoneIfUnset(...args);
  };
  return { ...real, adoptTimeZoneIfUnset };
});

import type { DB } from "@/db";
import { sessions } from "@/db/schema";
import { createSession, currentSessionTokenHash, destroySession, getCurrentUser } from "@/lib/auth";
import { getGroupScope } from "@/lib/group-scope";
import { changePassword, listSessions, registerUser } from "@/server/users";
import { createWalletGroup } from "@/server/wallet-groups";
import { makeUser, useFreshDb } from "../helpers";

const { selectGroupAction } = await import("@/app/(app)/actions");
const { loginAction } = await import("@/app/(auth)/login/actions");

let db: DB;
let alice: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  db = await useFreshDb();
  alice = await makeUser(db, "alice@example.com");
  browser.jar.clear();
  hook.afterPasswordCheck = async () => {};
});

/** One request from the browser to that address. */
function on<T>(scheme: "https" | "http", request: () => Promise<T>): Promise<T> {
  browser.https = scheme === "https";
  return request();
}
const signedIn = async () => (await getCurrentUser())?.id === alice.id;
const thisDevice = async () => (await listSessions(alice.id, await currentSessionTokenHash())).filter((s) => s.current).map((s) => s.id);
const sessionCount = () => db.$count(sessions, eq(sessions.userId, alice.id));

describe("S24-WEB: a password change", () => {
  it("WEB-9: a sign-in with the old password, checked just before the change, is not signed in after it", async () => {
    const ana = await registerUser({ username: "ana", password: "password1" });
    hook.afterPasswordCheck = () =>
      changePassword(ana.id, { currentPassword: "password1", newPassword: "password2" }, { keepSessionTokenHash: null });
    const form = new FormData();
    for (const [k, v] of Object.entries({ identifier: "ana", password: "password1", timeZone: "" })) form.set(k, v);
    const got = await on("http", () => loginAction({}, form));
    expect(got).toMatchObject({ message: "Invalid user ID, email or password", values: { identifier: "ana" } });
    expect([await db.$count(sessions, eq(sessions.userId, ana.id)), browser.jar.size]).toEqual([0, 0]);
  });
});

describe("S24-WEB: one host name over HTTPS and over plain HTTP", () => {
  it("WEB-14: a browser signed in on https:// can sign in on http:// too, and signing out over HTTPS ends both", async () => {
    await on("https", () => createSession(alice.id));
    await on("http", () => createSession(alice.id));
    expect(await on("http", signedIn)).toBe(true);
    expect(await on("https", signedIn)).toBe(true);
    // "This device" on /account is the session of the address in use.
    const [secure, plain] = [await on("https", thisDevice), await on("http", thisDevice)];
    expect([secure.length, plain.length, secure[0] === plain[0]]).toEqual([1, 1, false]);

    await on("https", destroySession);
    expect([await on("https", signedIn), await on("http", signedIn), await sessionCount(), browser.jar.size]).toEqual([false, false, 0, 0]);
  });

  it("WEB-14: signing out over plain HTTP ends that session and leaves the one of https://, which the browser does not send", async () => {
    await on("https", () => createSession(alice.id));
    await on("http", () => createSession(alice.id));
    await on("http", destroySession);
    expect([await on("http", signedIn), await on("https", signedIn), await sessionCount()]).toEqual([false, true, 1]);
  });

  it("WEB-14: a plain session of before the cookie had two names stays signed in until the next sign-in or sign-out", async () => {
    const old = async () => {
      await on("http", () => createSession(alice.id));
      const [[name, cookie]] = browser.jar;
      browser.jar.delete(name);
      browser.jar.set("et_session", cookie);
    };
    await old();
    expect(await on("http", signedIn)).toBe(true);
    await on("http", destroySession);
    expect([await on("http", signedIn), await sessionCount(), browser.jar.size]).toEqual([false, 0, 0]);
    // A new sign-in replaces it: it is no longer the one that is read.
    await old();
    const [before] = await on("http", thisDevice);
    await on("http", () => createSession(alice.id));
    expect((await on("http", thisDevice))[0]).not.toBe(before);
  });

  it("WEB-16: a wallet group chosen over HTTPS does not stop the choice of another one over plain HTTP", async () => {
    const { id: business } = await createWalletGroup(alice.id, { name: "Business" });
    const { id: travel } = await createWalletGroup(alice.id, { name: "Travel" });
    const select = async (id: number) => {
      const form = new FormData();
      form.set("groupId", String(id));
      await expect(selectGroupAction(form)).rejects.toThrow("redirect /");
      return (await getGroupScope()).selected?.id;
    };
    await on("https", () => createSession(alice.id));
    await on("http", () => createSession(alice.id));
    expect(await on("https", () => select(business))).toBe(business);
    expect(await on("http", () => select(travel))).toBe(travel);
  });
});
