import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { recurringTransactions, transactions } from "@/db/schema";
import { MAX_AMOUNT_MINOR } from "@/lib/money";
import { buildBackup, buildTransactionsCsv } from "@/server/export";
import { previewImport } from "@/server/import";
import { getRecurring, materializeDueRecurring, resumeRecurring, updateRecurring } from "@/server/recurring";
import { listTransactions } from "@/server/transactions";
import { createWallet, getWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

describe("SWEEP2 amount cap", () => {
  it("SWEEP2-4: a repeating entry stored before the cap does not keep writing entries above MAX_AMOUNT_MINOR", async () => {
    const u = await makeUser(db, "a@example.com");
    const w = await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    // A rule saved before the cap existed (the services refuse this amount now).
    const [rule] = await db.insert(recurringTransactions).values({
      userId: u.id,
      walletId: w.id,
      kind: "expense",
      categoryId: u.cat("Food"),
      amountMinor: 2 * MAX_AMOUNT_MINOR,
      note: null,
      frequency: "monthly",
      interval: 1,
      startDate: "2026-10-01",
      endDate: null,
      nextDate: "2026-11-01",
    }).returning();
    await materializeDueRecurring(u.id, "2026-12-09");
    const { items } = await listTransactions(u.id, {});
    expect(items.filter((t) => t.amountMinor > MAX_AMOUNT_MINOR)).toEqual([]);
    // Paused with the reason /recurring shows; resuming is refused until the amount is edited.
    expect(await getRecurring(u.id, rule.id)).toMatchObject({
      status: "paused",
      blockedBy: "The amount is above the largest this app stores.",
      blockedFix: "edit",
    });
    await expect(resumeRecurring(u.id, rule.id, "2026-12-09")).rejects.toThrow("Edit the amount first, then resume.");
    // Editing it to a valid amount lifts the block; resuming then lets it run again.
    await updateRecurring(
      u.id,
      rule.id,
      { walletId: w.id, categoryId: u.cat("Food"), amountMinor: 500, frequency: "monthly", interval: 1, nextDate: "2026-11-01" },
      "2026-12-09",
    );
    expect(await getRecurring(u.id, rule.id)).toMatchObject({ status: "paused", blockedBy: null, blockedFix: null });
    await resumeRecurring(u.id, rule.id, "2026-12-09");
    await materializeDueRecurring(u.id, "2027-01-01");
    expect((await listTransactions(u.id, {})).items.map((t) => [t.date, t.amountMinor])).toEqual([["2027-01-01", 500]]);
  });

  it("checked: an account holding a pre-cap amount still lists and exports (the backup is refused on import with a problem)", async () => {
    const u = await makeUser(db, "a@example.com");
    const w = await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    await db.insert(transactions).values({
      userId: u.id, walletId: w.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 2 * MAX_AMOUNT_MINOR, date: "2026-01-02",
    });
    expect((await listTransactions(u.id, {})).items[0].amountMinor).toBe(2 * MAX_AMOUNT_MINOR);
    expect((await getWallet(u.id, w.id, { balanceOn: "2026-12-09" }))!.balanceMinor).toBe(-2 * MAX_AMOUNT_MINOR);
    const backup = JSON.stringify(await buildBackup(u.id));
    await buildTransactionsCsv(u.id);
    const other = await makeUser(db, "b@example.com");
    const p = await previewImport(other.id, backup);
    expect(p.ok).toBe(false);
  });
});
