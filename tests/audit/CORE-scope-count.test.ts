// Review of the CORE-1 fix: the "N in all" figure of a category nobody used.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { listCategoriesWithUsage } from "@/server/categories";
import { createTransaction } from "@/server/transactions";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

describe("CORE-1 follow-up", () => {
  it("CORE-1: scopeCount is 0 for an unused category and counts entries otherwise, with and without a group", async () => {
    const wallet = await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    for (const amountMinor of [500, 700]) {
      await createTransaction(user.id, { walletId: wallet.id, kind: "expense", categoryId: user.cat("Food"), amountMinor, date: "2026-11-01" });
    }
    const all = await listCategoriesWithUsage(user.id, { month: "2026-11" });
    const scoped = await listCategoriesWithUsage(user.id, { month: "2026-11", groupId: wallet.groupId });
    for (const list of [all, scoped]) {
      expect(list.find((c) => c.id === user.cat("Food"))).toMatchObject({ scopeCount: 2, transactionCount: 2, monthCount: 2 });
      const unused = list.filter((c) => c.id !== user.cat("Food"));
      expect(unused.length).toBeGreaterThan(0);
      expect(unused.map((c) => c.scopeCount)).toEqual(unused.map(() => 0));
      expect(unused.map((c) => c.transactionCount)).toEqual(unused.map(() => 0));
    }
  });
});
