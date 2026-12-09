import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { moveMonth } from "@/lib/calendar";
import { previewImport, runImport } from "@/server/import";
import { listWallets } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

const spendee = (type: string) =>
  [
    "Date,Wallet,Type,Category name,Amount,Currency,Note,Labels,Author",
    `2026-08-17T08:41:34+00:00,Joint,${type},Food,30.00000000,EUR,lunch,,"Jane Doe"`,
  ].join("\n");

function backup(extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    app: "expenses-tracker",
    version: 1,
    wallets: [{ id: 1, name: "Cash", currency: "EUR", initialBalanceMinor: 0 }],
    categories: [{ id: 1, name: "Food", kind: "expense" }],
    transactions: [{ date: "2026-01-02", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 100 }],
    transfers: [],
    ...extra,
  });
}

describe("SWEEP2 hostile imports", () => {
  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"])(
    "SWEEP2-1: a Spendee row of type %j is a problem in the preview, not a crash or an entry",
    async (type) => {
      const u = await makeUser(db, "a@example.com");
      const p = await previewImport(u.id, spendee(type));
      expect(p.ok).toBe(false);
      expect(p.problems.map((x) => x.message).join("\n")).toMatch(/is not supported/);
    },
  );

  it.each([
    "0000-01-01T00:00:00.000Z",
    "0001-01-01T00:30:00+01:00",
  ])("SWEEP2-2: an archived wallet with archivedAt %j is refused in the preview or imported, never a crash", async (archivedAt) => {
    const u = await makeUser(db, "a@example.com");
    const text = backup({
      wallets: [{ id: 1, name: "Cash", currency: "EUR", initialBalanceMinor: 0, archived: true, archivedAt }],
    });
    const p = await previewImport(u.id, text);
    if (!p.ok) return; // a problem in the preview is the right outcome
    const r = await runImport(u.id, text);
    expect(r.imported).toBe(true);
    expect((await listWallets(u.id, { includeArchived: true })).map((w) => w.name)).toContain("Cash");
  });

  it("SWEEP2-1: the month grid's key lookup ignores inherited property names", () => {
    expect(moveMonth("2026-05", "constructor")).toBeNull();
    expect(moveMonth("2026-05", "toString")).toBeNull();
    expect(moveMonth("2026-05", "ArrowRight")).toBe("2026-06");
  });

  const archivedWallet = (archivedAt: string) =>
    backup({ wallets: [{ id: 1, name: "Cash", currency: "EUR", initialBalanceMinor: 0, archived: true, archivedAt }] });
  const archivedCategory = (archivedAt: string) =>
    backup({
      categories: [
        { id: 1, name: "Food", kind: "expense" },
        { id: 2, name: "Old", kind: "expense", archived: true, archivedAt },
      ],
    });

  it.each([
    ["wallets[0].archivedAt", archivedWallet("0000-01-01T00:00:00.000Z")],
    ["wallets[0].archivedAt", archivedWallet("0001-01-01T00:30:00+01:00")],
    ["wallets[0].archivedAt", archivedWallet("1900-01-01T00:30:00+01:00")], // 1899-12-31 in UTC
    ["wallets[0].archivedAt", archivedWallet("3000-01-01T00:00:00.000Z")],
    ["wallets[0].archivedAt", archivedWallet("9999-12-31T23:59:59.999Z")],
    ["categories[1].archivedAt", archivedCategory("0000-01-01T00:00:00.000Z")],
    ["categories[1].archivedAt", archivedCategory("3000-01-01T00:00:00.000Z")],
  ])("SWEEP2-2: an archivedAt outside the app's dates is a problem on %s in the preview", async (field, text) => {
    const u = await makeUser(db, "a@example.com");
    const p = await previewImport(u.id, text);
    expect(p.ok).toBe(false);
    expect(p.problems).toContainEqual({ path: field, message: "Expected a time between 1900-01-01 and 2999-12-31 (UTC)." });
  });

  it.each([
    archivedWallet("1900-01-01T00:00:00.000Z"),
    archivedWallet("2999-12-31T23:59:59.999Z"),
    archivedCategory("1900-01-01T00:00:00.000Z"),
    archivedCategory("2999-12-31T23:30:00-00:29"),
  ])("SWEEP2-2: an archivedAt on the first or last supported day imports (%#)", async (text) => {
    const u = await makeUser(db, "a@example.com");
    const p = await previewImport(u.id, text);
    expect(p.problems).toEqual([]);
    expect((await runImport(u.id, text)).imported).toBe(true);
  });
});


describe("SWEEP2 hostile backups (checked)", () => {
  const W = [{ id: 1, name: "Cash", currency: "EUR", initialBalanceMinor: 0 }, { id: 2, name: "Bank", currency: "USD", initialBalanceMinor: 0 }];
  const cases: [string, Record<string, unknown>][] = [
    ["dangling wallet", { transactions: [{ date: "2026-01-02", kind: "expense", walletId: 9, categoryId: 1, amountMinor: 1 }] }],
    ["dangling category", { transactions: [{ date: "2026-01-02", kind: "expense", walletId: 1, categoryId: 9, amountMinor: 1 }] }],
    ["dangling recurring", { transactions: [{ date: "2026-01-02", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 1, recurringId: 4 }] }],
    ["duplicate wallet ids", { wallets: [W[0], { ...W[1], id: 1 }] }],
    ["duplicate category ids", { categories: [{ id: 1, name: "Food", kind: "expense" }, { id: 1, name: "Pay", kind: "income" }] }],
    ["transfer legs disagree", { wallets: W, transfers: [{ date: "2026-01-02", fromWalletId: 1, toWalletId: 1, amountMinor: 5 }] }],
    ["transfer same currency received differs", { wallets: [W[0], { ...W[1], currency: "EUR" }], transfers: [{ date: "2026-01-02", fromWalletId: 1, toWalletId: 2, amountMinor: 5, receivedAmountMinor: 6 }] }],
    ["budget missing category", { budgets: [{ category: "Nope", currency: "EUR", amountMinor: 5 }] }],
    ["budget income category", { categories: [{ id: 1, name: "Food", kind: "expense" }, { id: 2, name: "Pay", kind: "income" }], budgets: [{ category: "Pay", currency: "EUR", amountMinor: 5 }] }],
    ["recurring interval 0", { recurring: [{ id: 1, walletId: 1, kind: "expense", category: "Food", amountMinor: 5, frequency: "daily", interval: 0, startDate: "2026-01-01" }] }],
    ["recurring next before start", { recurring: [{ id: 1, walletId: 1, kind: "expense", category: "Food", amountMinor: 5, frequency: "daily", startDate: "2026-01-02", nextDate: "2026-01-01" }] }],
    ["recurring 1900 daily", { recurring: [{ id: 1, walletId: 1, kind: "expense", category: "Food", amountMinor: 5, frequency: "daily", startDate: "1900-01-01", nextDate: "1900-01-01" }] }],
    ["amount at cap", { transactions: [{ date: "2026-01-02", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 1e13 }] }],
    ["amount above cap", { transactions: [{ date: "2026-01-02", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 1e13 + 1 }] }],
    ["initial balance above cap", { wallets: [{ ...W[0], initialBalanceMinor: -(1e13 + 1) }] }],
    ["date 1899", { transactions: [{ date: "1899-12-31", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 1 }] }],
    ["date 3000", { transactions: [{ date: "3000-01-01", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 1 }] }],
    ["huge string", { wallets: [{ ...W[0], name: "x".repeat(1_000_000) }] }],
    ["wrong types", { wallets: "nope", transactions: {} }],
    ["future version", { version: 2 }],
    ["proto keys", { __proto__: { polluted: true }, constructor: { prototype: { x: 1 } }, groups: [{ name: "__proto__" }, { name: "constructor" }], tags: [{ name: "__proto__" }, { name: "constructor" }] }],
    ["manual rate exponent", { manualRates: [{ currency: "USD", base: "EUR", effectiveDate: "2026-01-01", rate: "1e5" }] }],
    ["manual rate tiny", { manualRates: [{ currency: "USD", base: "EUR", effectiveDate: "2026-01-01", rate: "0.000000000001" }] }],
  ];
  it.each(cases)("%s: a problem in the preview, or a clean import, never a throw", async (_name, extra) => {
    const u = await makeUser(db, "a@example.com");
    // A literal "__proto__" key (JSON.parse makes it an own property) at the top and inside a wallet.
    const text = backup(extra).replace(/^\{/, '{"__proto__":{"polluted":true},').replace('{"id":1,', '{"__proto__":{"archived":true},"id":1,');
    const p = await previewImport(u.id, text);
    if (p.ok) {
      const r = await runImport(u.id, text);
      expect(r.imported).toBe(true);
    } else {
      expect(p.problems.length).toBeGreaterThan(0);
    }
  });
});
