// Audit check (area AUTH): deleteAccount removes every row of the user in every table and nothing of anyone else's.
import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { DB } from "@/db";
import { createWallet } from "@/server/wallets";
import { createTransaction } from "@/server/transactions";
import { createTransfer } from "@/server/transfers";
import { createRecurringEntry } from "@/server/recurring";
import { setBudget } from "@/server/budgets";
import { setManualRate } from "@/server/manual-rates";
import { createWalletGroup } from "@/server/wallet-groups";
import { deleteAccount, registerUser } from "@/server/users";
import { listCategories } from "@/server/categories";
import { useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

async function fill(username: string) {
  const u = await registerUser({ username, password: "password1" });
  const cats = await listCategories(u.id);
  const food = cats.find((c) => c.kind === "expense")!.id;
  const a = await createWallet(u.id, { name: "A", currency: "EUR", initialBalanceMinor: 0 });
  const b = await createWallet(u.id, { name: "B", currency: "USD", initialBalanceMinor: 0 });
  await createWalletGroup(u.id, { name: "Second", walletIds: [b.id] });
  await createTransaction(u.id, { kind: "expense", walletId: a.id, categoryId: food, amountMinor: 100, date: "2026-01-01", note: null, tags: ["t1"] });
  await createTransfer(u.id, { fromWalletId: a.id, toWalletId: b.id, amountMinor: 100, receivedAmountMinor: 110, date: "2026-01-02", note: null });
  await createRecurringEntry(u.id, { kind: "expense", walletId: a.id, categoryId: food, amountMinor: 5, date: "2026-01-03", note: null }, { frequency: "monthly", interval: 1, endDate: null }, "2026-03-05");
  await setBudget(u.id, { categoryId: food, currency: "EUR", amountMinor: 1000 });
  await setBudget(u.id, { categoryId: null, currency: "EUR", amountMinor: 5000 });
  await setManualRate(u.id, { currency: "USD", base: "EUR", effectiveDate: "2026-01-01", rate: "0.9" });
  await db.execute(sql`insert into sessions (token_hash, user_id, expires_at) values (${`h-${username}`}, ${u.id}, now() + interval '1 day')`);
  return u;
}

const TABLES = ["wallet_groups", "wallets", "categories", "budgets", "recurring_transactions", "transfers", "transactions", "tags", "manual_exchange_rates", "sessions"];

type Rows = { rows: { n: number }[] };

async function counts(userId: number) {
  const out: Record<string, number> = {};
  for (const t of TABLES) {
    const r = (await db.execute(sql.raw(`select count(*)::int as n from "${t}" where user_id = ${userId}`))) as unknown as Rows;
    out[t] = Number(r.rows[0]!.n);
  }
  const tt = (await db.execute(
    sql.raw(`select count(*)::int as n from transaction_tags tt join transactions t on t.id = tt.transaction_id where t.user_id = ${userId}`),
  )) as unknown as Rows;
  out.transaction_tags = Number(tt.rows[0]!.n);
  return out;
}

describe("AUTH audit: deleteAccount", () => {
  it("removes every row of the user and keeps the other user's", async () => {
    const ana = await fill("ana");
    const bob = await fill("bob");
    const bobBefore = await counts(bob.id);
    await deleteAccount(ana.id, { currentPassword: "password1", confirmUsername: "ANA" });
    expect(Object.values(await counts(ana.id)).every((n) => n === 0)).toBe(true);
    expect(await counts(bob.id)).toEqual(bobBefore);
    expect(Object.values(bobBefore).every((n) => n > 0)).toBe(true);
  });
});
