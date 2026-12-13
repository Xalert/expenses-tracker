import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { categories } from "@/db/schema";
import { archiveCategory, createCategory } from "@/server/categories";
import { buildBackup, buildTransactionsCsv } from "@/server/export";
import { previewImport, runImport } from "@/server/import";
import { setManualRate } from "@/server/manual-rates";
import { createRecurringEntry } from "@/server/recurring";
import { setBudget } from "@/server/budgets";
import { createTransaction } from "@/server/transactions";
import { createTransfer } from "@/server/transfers";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { archiveWallet, createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

async function seedEverything(email: string) {
  const u = await makeUser(db, email);
  const travel = await createWalletGroup(u.id, { name: "Travel", color: "teal" });
  const oldGroup = await createWalletGroup(u.id, { name: "Old stuff" });
  const eur = await createWallet(u.id, { name: "Main", currency: "EUR", initialBalanceMinor: -2_550 });
  const jpy = await createWallet(u.id, { name: "Tokyo", currency: "JPY", initialBalanceMinor: 30_000, groupId: travel.id } as never);
  const kwd = await createWallet(u.id, { name: "Kuwait", currency: "KWD", initialBalanceMinor: 1_234 });
  const usd = await createWallet(u.id, { name: "-Card", currency: "USD", initialBalanceMinor: 5 });
  const legacy = await createWallet(u.id, { name: "Legacy", currency: "EUR", initialBalanceMinor: 0, groupId: oldGroup.id } as never);
  const coffee = await createCategory(u.id, { name: "Coffee", kind: "expense" });
  await db.update(categories).set({ color: "teal" }).where(eq(categories.id, coffee.id));
  const gym = await createCategory(u.id, { name: "Gym", kind: "expense" });
  const t = (walletId: number, kind: "expense" | "income", categoryId: number, amountMinor: number, date: string, note?: string, tags?: string[]) =>
    createTransaction(u.id, { walletId, kind, categoryId, amountMinor, date, note, tags });
  await t(eur.id, "expense", coffee.id, 350, "2026-01-02", "=1+2, \"quoted\"", ["trip", "=eq"]);
  await t(eur.id, "expense", coffee.id, 350, "2026-01-02", "=1+2, \"quoted\"", ["trip", "=eq"]);
  await t(eur.id, "expense", gym.id, 4_000, "2026-01-03", "+plus; semi");
  await t(jpy.id, "expense", u.cat("Food"), 1_500, "2026-01-04", "@at");
  await t(kwd.id, "income", u.cat("Salary"), 1_001, "2026-01-05", "'quote");
  await t(usd.id, "expense", u.cat("Food"), 1, "2026-01-06", "-minus");
  await t(legacy.id, "expense", u.cat("Food"), 100, "2026-01-07");
  await createTransfer(u.id, { fromWalletId: eur.id, toWalletId: jpy.id, amountMinor: 10_000, receivedAmountMinor: 16_000, date: "2026-01-08", note: "fx" });
  await createTransfer(u.id, { fromWalletId: kwd.id, toWalletId: eur.id, amountMinor: 1_000, receivedAmountMinor: 3_000, date: "2026-01-09" });
  await setManualRate(u.id, { currency: "KWD", base: "EUR", effectiveDate: "2026-01-01", rate: "3.25" } as never);
  await setBudget(u.id, { categoryId: null, currency: "EUR", amountMinor: 100_000 });
  await setBudget(u.id, { categoryId: coffee.id, currency: "EUR", amountMinor: 5_000 });
  await createRecurringEntry(
    u.id,
    { walletId: eur.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 999, date: "2026-01-01", note: "rent" },
    { frequency: "monthly", interval: 1 },
    "2026-03-15",
  );
  await createRecurringEntry(
    u.id,
    { walletId: eur.id, kind: "income", categoryId: u.cat("Salary"), amountMinor: 50_000, date: "2025-10-01", note: "ended" },
    { frequency: "monthly", interval: 1, endDate: "2025-12-01" },
    "2026-03-15",
  );
  await archiveCategory(u.id, gym.id);
  await archiveWallet(u.id, usd.id);
  await archiveWalletGroup(u.id, oldGroup.id);
  return u;
}

const strip = (b: Awaited<ReturnType<typeof buildBackup>>) => ({ ...b, exportedAt: "x" });

describe("IMPEXP round trips", () => {
  it("backup -> import into a fresh user -> backup is identical", async () => {
    const a = await seedEverything("a@example.com");
    const b = await makeUser(db, "b@example.com");
    const first = await buildBackup(a.id);
    const res = await runImport(b.id, JSON.stringify(first));
    expect(res.problems).toEqual([]);
    expect(res.imported).toBe(true);
    const second = await buildBackup(b.id);
    // archivedAt of archived categories/wallets survive; compare whole documents
    expect(strip(second)).toEqual(strip(first));
    const again = await previewImport(b.id, JSON.stringify(first));
    expect(again.transactionsToAdd + again.transfersToAdd + again.recurringToAdd + again.budgetsToAdd + again.manualRatesToAdd).toBe(0);
  });

  it("CSV -> import into a fresh user -> CSV is identical, and a second import adds nothing", async () => {
    const a = await seedEverything("a@example.com");
    const c = await makeUser(db, "c@example.com");
    const first = await buildTransactionsCsv(a.id);
    const res = await runImport(c.id, first);
    expect(res.problems).toEqual([]);
    const second = await buildTransactionsCsv(c.id);
    expect(second).toEqual(first);
    const again = await previewImport(c.id, first);
    expect(again.ok).toBe(true);
    expect(again.transactionsToAdd + again.transfersToAdd).toBe(0);
  });
});
