// Audit proofs (area AUTH): the sign-in and /account Server Actions. Same mocks as tests/auth-actions.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import { RateLimiter, setPasswordLimiters } from "@/lib/rate-limit";
import { registerUser } from "@/server/users";
import { useFreshDb } from "../helpers";

const ctx = vi.hoisted(() => ({ userId: 0, tokenHash: "current" as string | null }));

vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: ctx.userId }),
  currentSessionTokenHash: async () => ctx.tokenHash,
  createSession: async () => {},
  clearSessionCookie: async () => {},
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

const { loginAction } = await import("@/app/(auth)/login/actions");
const { changePasswordAction, signOutSessionAction, updateProfileAction } = await import("@/app/(app)/account/actions");

const PW = "password1";
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
  void db;
  setPasswordLimiters({
    identifier: new RateLimiter({ limit: 5, windowMs: 15 * 60_000 }),
    address: new RateLimiter({ limit: 30, windowMs: 15 * 60_000 }),
  });
  Object.assign(ctx, { userId: 0, tokenHash: "current" });
});

describe("AUTH audit", () => {
  it("AUTH-1: a names-only profile save with any 'current password' must not reset the /account password limit", async () => {
    const ana = await registerUser({ username: "ana", password: PW });
    ctx.userId = ana.id;
    const guess = (pw: string) =>
      changePasswordAction({}, fd({ currentPassword: pw, newPassword: "newpass123", confirmPassword: "newpass123" }));
    for (let i = 0; i < 4; i++) expect((await guess(`wrong-${i}`)).fieldErrors?.currentPassword).toBeDefined();
    // Same user ID, no email: identity unchanged, so the password is never checked, yet the save counts as a success.
    const saved = await updateProfileAction({}, fd({ username: "ana", firstName: "Ana", currentPassword: "anything" }));
    expect(saved.ok).toBe(true);
    await guess("wrong-4"); // 5th wrong password inside the window
    // The 6th guess must be refused by the limit (5 failures / 15 min).
    expect((await guess("wrong-5")).message).toMatch(/^Too many password attempts/);
  });

  it("AUTH-1b: a names-only profile change is never refused (SPEC), even with the password field filled while locked", async () => {
    const ana = await registerUser({ username: "ana", password: PW });
    ctx.userId = ana.id;
    for (let i = 0; i < 5; i++) {
      await changePasswordAction({}, fd({ currentPassword: `wrong-${i}`, newPassword: "newpass123", confirmPassword: "newpass123" }));
    }
    // A password manager fills currentPassword; the identity is unchanged, so no password is needed.
    const saved = await updateProfileAction({}, fd({ username: "ana", firstName: "Ana", currentPassword: PW }));
    expect(saved).toMatchObject({ ok: true, message: "Profile saved." });
  });

  it("AUTH-2: concurrent sign-in attempts must not get past the identifier limit", async () => {
    await registerUser({ username: "ana", password: PW });
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => loginAction({}, fd({ identifier: "ana", password: `wrong-${i}` }))),
    );
    const checked = results.filter((r) => r.message === "Invalid user ID, email or password").length;
    // At most 5 password checks per identifier per window; the rest must be refused without a check.
    expect(checked).toBeLessThanOrEqual(5);
  });

  it("AUTH-3: signing out a session id beyond a Postgres integer answers 'no longer signed in', not a 500", async () => {
    const ana = await registerUser({ username: "ana", password: PW });
    ctx.userId = ana.id;
    const result = await signOutSessionAction({}, fd({ sessionId: "2147483648" })).catch((e: Error) => ({
      thrown: e.message,
    }));
    expect(result).toEqual({ message: "That device is no longer signed in." });
  });
});
