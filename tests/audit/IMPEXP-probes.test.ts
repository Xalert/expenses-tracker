import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { parseCsv } from "@/lib/csv";
import { buildBackup, buildTransactionsCsv } from "@/server/export";
import { previewImport } from "@/server/import";
import { createTransaction } from "@/server/transactions";
import { createTransfer } from "@/server/transfers";
import { createWalletGroup } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

const walletRows = (csv: string) =>
  parseCsv(csv)
    .records.slice(1)
    .filter((r) => r.cells[1] === "wallet")
    .map((r) => r.cells[2]);

describe("IMPEXP probes", () => {
  it("IMPEXP-1: a category / tag / amount-filtered CSV export only writes wallet rows for the wallets its rows use", async () => {
    const u = await makeUser(db, "a@example.com");
    const used = await createWallet(u.id, { name: "Used", currency: "EUR", initialBalanceMinor: 0 });
    await createWallet(u.id, { name: "Unused", currency: "EUR", initialBalanceMinor: 0 });
    await createTransaction(u.id, { walletId: used.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 500, date: "2026-01-02", tags: ["x"] });
    // What the route passes for ?category=<id>, ?tag=<id>, ?min=1
    const byCategory = await buildTransactionsCsv(u.id, { categoryIds: [u.cat("Food")] });
    const byAmount = await buildTransactionsCsv(u.id, { minAmount: "1" });
    // For contrast, the singular field the scope check looks at:
    const bySingular = await buildTransactionsCsv(u.id, { categoryId: u.cat("Food") });
    expect(walletRows(bySingular)).toEqual(["Used"]);
    expect({ byCategory: walletRows(byCategory), byAmount: walletRows(byAmount) }).toEqual({ byCategory: ["Used"], byAmount: ["Used"] });
  });

  it("IMPEXP-2: the CSV of a transfer between two same-named wallets of one currency is refused, pointing to the backup (known gap, see DECISIONS)", async () => {
    const u = await makeUser(db, "a@example.com");
    const g = await createWalletGroup(u.id, { name: "Shared" });
    const mine = await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    const shared = await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0, groupId: g.id });
    await createTransfer(u.id, { fromWalletId: mine.id, toWalletId: shared.id, amountMinor: 1_000, date: "2026-01-02" });
    await createTransaction(u.id, { walletId: mine.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 500, date: "2026-01-03" });
    const csv = await buildTransactionsCsv(u.id);
    const p = await previewImport(u.id, csv);
    // A CSV wallet is its name + currency, so the transfer row names one wallet twice and the file is refused.
    expect(p.ok).toBe(false);
    expect(p.problems).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^to_wallet: A transfer needs two different wallets\. .*cannot be told apart in a CSV: use the JSON backup/),
      }),
    ]);
    // The backup carries such an account.
    const backup = JSON.stringify(await buildBackup(u.id));
    const other = await makeUser(db, "b@example.com");
    expect((await previewImport(other.id, backup)).problems).toEqual([]);
  });
});

describe("IMPEXP CSV reading", () => {
  it("IMPEXP-3: a semicolon CSV that starts with a blank line is read (blank lines are skipped)", async () => {
    const u = await makeUser(db, "a@example.com");
    const csv = "\r\ndate;type;wallet;currency;amount;category\r\n2026-01-02;expense;Main;EUR;12,50;Food\r\n";
    const p = await previewImport(u.id, csv);
    expect(p.problems).toEqual([]);
    expect(p.transactionsToAdd).toBe(1);
  });
});
