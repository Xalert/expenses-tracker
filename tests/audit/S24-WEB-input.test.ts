// Sweep 2026-12-24, area WEB: what a form or a URL may carry: a return target, and a NUL character, which Postgres refuses
// in any text. Next's request APIs are mocked, the Server Actions and the services run for real.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: 0, username: "" }));

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));
vi.mock("@/lib/auth", async (importOriginal) => {
  const user = async () => ({ id: session.userId, username: session.username, timeZone: "UTC" });
  return { ...(await importOriginal<typeof import("@/lib/auth")>()), requireUser: user, getCurrentUser: user };
});

import type { DB } from "@/db";
import { recurringTransactions } from "@/db/schema";
import { RateLimiter, setPasswordLimiters } from "@/lib/rate-limit";
import { safeReturnTo } from "@/lib/return-to";
import { listTags } from "@/server/tags";
import { createTransaction, listTransactions } from "@/server/transactions";
import { createWalletGroup } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const { loginAction } = await import("@/app/(auth)/login/actions");
const { registerAction } = await import("@/app/(auth)/register/actions");
const { updateProfileAction } = await import("@/app/(app)/account/actions");
const wallets = await import("@/app/(app)/wallets/actions");
const cats = await import("@/app/(app)/categories/actions");
const entries = await import("@/app/(app)/transactions/actions");
const { bulkEditAction } = await import("@/app/(app)/transactions/bulk-actions");
const { updateRecurringAction } = await import("@/app/(app)/recurring/actions");
const { GET: exportTransactions } = await import("@/app/api/export/transactions/route");

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

/** What a request answered: the action's state, "redirect <url>", or "threw: …" (a server error for the user). */
async function answer(request: Promise<unknown>): Promise<unknown> {
  try {
    return await request;
  } catch (err) {
    if (err instanceof RedirectSignal) return `redirect ${err.url}`;
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
    return `threw: ${(err as Error).message.split("\n")[0].slice(0, 60)}${cause}`;
  }
}

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
let cash: number;
let card: number;

beforeEach(async () => {
  setPasswordLimiters({
    identifier: new RateLimiter({ limit: 5, windowMs: 15 * 60_000 }),
    address: new RateLimiter({ limit: 30, windowMs: 15 * 60_000 }),
  });
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
  Object.assign(session, { userId: user.id, username: "alice-example.com" });
  cash = (await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 })).id;
  card = (await createWallet(user.id, { name: "Card", currency: "EUR", initialBalanceMinor: 0 })).id;
});

const addEntry = (note: string | null, tags?: string[]) =>
  createTransaction(user.id, { walletId: cash, kind: "expense", categoryId: user.cat("Food"), amountMinor: 500, date: "2026-12-01", note, tags });

describe("S24-WEB: the return target", () => {
  it("WEB-2: safeReturnTo refuses a path that resolves to //host", () => {
    // Next.js's router resolves the target against the page and then follows the pathname: "//evil.example/x".
    for (const value of ["/..//evil.example/x", "/.//evil.example/x", "/a/..//evil.example/x", "/%2e%2e//evil.example/x"]) {
      expect(safeReturnTo(value), value).toBe("/transactions");
    }
    expect(safeReturnTo("/transactions?q=a//b&month=2026-11")).toBe("/transactions?q=a//b&month=2026-11");
  });
});

describe("S24-WEB: a NUL character, which Postgres refuses in any text", () => {
  const NUL = "a\u0000b";
  const entryForm = (over: Record<string, string>) =>
    fd({ walletId: String(cash), categoryId: String(user.cat("Food")), kind: "expense", amount: "5", date: "2026-12-01", note: "", tags: "", returnTo: "/transactions", ...over });
  const newAccount = (over: Record<string, string>) => fd({ username: "bob", password: "password1", email: "", firstName: "", lastName: "", timeZone: "", ...over });

  it("WEB-4: is refused in an email and a sign-in name, and left out of a person's name and a search", async () => {
    const signIn = (identifier: string) => answer(loginAction({}, fd({ identifier, password: "password1", timeZone: "" })));
    expect(await signIn(NUL)).toMatchObject({ message: "Invalid user ID, email or password" });
    expect(await signIn(`${NUL}@example.com`)).toMatchObject({ message: "Invalid user ID, email or password" });
    expect(await answer(registerAction({}, newAccount({ email: `${NUL}@example.com` })))).toMatchObject({ fieldErrors: { email: expect.any(String) } });
    expect(await answer(registerAction({}, newAccount({ firstName: NUL })))).toBe("redirect /");
    const profile = { username: session.username, email: "alice@example.com", firstName: "", lastName: NUL, timeZone: "", currentPassword: "" };
    expect(await answer(updateProfileAction({}, fd(profile)))).toMatchObject({ ok: true, values: { lastName: "ab" } });

    await addEntry("cab ride");
    expect((await listTransactions(user.id, { q: NUL })).total).toBe(1);
    const csv = await exportTransactions(new NextRequest("http://app.test/api/export/transactions?q=a%00b"));
    expect(await csv.text()).toContain("cab ride");
  });

  it("WEB-4: is left out of the names, notes and tags of forms, never a server error", async () => {
    const food = user.cat("Food");
    const entry = await addEntry(null, ["trip"]);
    const tag = (await listTags(user.id))[0].id;
    const group = (await createWalletGroup(user.id, { name: "Business" })).id;
    const repeat = { frequency: "monthly", interval: 1, startDate: "2027-01-01", nextDate: "2027-01-01" } as const;
    const [rule] = await db
      .insert(recurringTransactions)
      .values({ userId: user.id, walletId: cash, kind: "expense", categoryId: food, amountMinor: 500, ...repeat })
      .returning();
    const transfer = { fromWalletId: String(cash), toWalletId: String(card), amount: "1", receivedAmount: "", date: "2026-12-01", returnTo: "/transactions" };
    const ruleForm = { walletId: String(cash), categoryId: String(food), amount: "5", frequency: "monthly", interval: "1", nextDate: "2027-01-01", endDate: "" };
    const requests: Record<string, () => Promise<unknown>> = {
      "new wallet": () => wallets.createWalletAction({}, fd({ name: NUL, currency: "EUR", initialBalance: "" })),
      "rename a wallet": () => wallets.updateWalletAction(cash, {}, fd({ name: NUL, initialBalance: "0" })),
      "new group": () => wallets.createGroupAction({}, fd({ name: NUL })),
      "rename a group": () => wallets.renameGroupAction(group, {}, fd({ name: NUL })),
      "new category": () => cats.createCategoryAction("expense", {}, fd({ name: NUL })),
      "rename a category": () => cats.renameCategoryAction(food, {}, fd({ name: NUL })),
      "new category from the entry form": () => entries.createCategoryFromEntryAction({}, fd({ kind: "expense", name: NUL })),
      "rename a tag": () => cats.renameTagAction(tag, {}, fd({ name: NUL })),
      "entry, note": () => entries.createTransactionAction({}, entryForm({ note: NUL })),
      "entry, tags": () => entries.createTransactionAction({}, entryForm({ tags: NUL })),
      "transfer, note": () => entries.createTransferAction({}, fd({ ...transfer, note: NUL })),
      "repeating entry, note": () => updateRecurringAction(rule.id, {}, fd({ ...ruleForm, note: NUL })),
      "bulk edit, tag": () => bulkEditAction({}, fd({ op: "addTag", ids: String(entry.id), tagName: NUL, list: "" })),
    };
    const failed: Record<string, unknown> = {};
    for (const [name, request] of Object.entries(requests)) {
      const got = await answer(request());
      if (typeof got === "string" && got.startsWith("threw")) failed[name] = got;
    }
    expect(failed).toEqual({});
  });
});
