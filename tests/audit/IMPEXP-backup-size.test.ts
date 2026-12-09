import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { transactions } from "@/db/schema";
import { buildBackup } from "@/server/export";
import { previewImport } from "@/server/import";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

describe("IMPEXP backup size", () => {
  it("IMPEXP-4: the app's own backup of an account of 30 000 entries (under the 50 000-entry limit) can be imported again", async () => {
    const u = await makeUser(db, "a@example.com");
    const w = await createWallet(u.id, { name: "Main", currency: "EUR", initialBalanceMinor: 0 });
    const N = 30_000;
    const rows = Array.from({ length: N }, (_, i) => ({
      userId: u.id,
      walletId: w.id,
      kind: "expense" as const,
      categoryId: u.cat("Food"),
      amountMinor: 1_000 + (i % 5_000),
      date: `2025-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      note: "Groceries at the corner shop",
      transferId: null,
    }));
    for (let i = 0; i < rows.length; i += 1000) await db.insert(transactions).values(rows.slice(i, i + 1000));
    // Exactly what GET /api/export/backup sends.
    const body = JSON.stringify(await buildBackup(u.id), null, 2) + "\n";
    const other = await makeUser(db, "b@example.com");
    const p = await previewImport(other.id, [{ name: "expenses-tracker-backup.json", text: body }]);
    expect({ bytes: Buffer.byteLength(body), problems: p.problems }).toEqual({ bytes: Buffer.byteLength(body), problems: [] });
  }, 120_000);
});
