import { sql } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { changeCategoryKind, createCategory, deleteCategory, listCategories, renameCategory } from "@/server/categories";
import { runImport } from "@/server/import";
import { reconcileWallet } from "@/server/reconcile";
import { createRecurringEntry, materializeDueRecurring } from "@/server/recurring";
import { listTags, renameTag } from "@/server/tags";
import { createTransaction, deleteTransaction, listTransactions, updateTransaction } from "@/server/transactions";
import { createTransfer, deleteTransfer, updateTransfer } from "@/server/transfers";
import { deleteAccount } from "@/server/users";
import { createWalletGroup, deleteWalletGroup, listWalletGroups } from "@/server/wallet-groups";
import { createWallet, deleteWallet, listWallets, updateWallet } from "@/server/wallets";
import { expect, test } from "./support/fixtures";
import { categoryByName, seedEntry, seedUser, seedWallet } from "./support/seed";

/**
 * Two requests of one account at the same moment (two tabs, or a phone and a computer), through the services: they need
 * a real Postgres (the unit tests' PGlite has one connection, so two transactions never overlap there) and no browser.
 * Each pair runs a few times: without its fix, every one of them fails within the first two or three.
 */
const TIMES = 3;

/** What the losing side of a pair may answer: a message for the user (ServiceError), never a database error. */
function expectOnlyMessages(runs: PromiseSettledResult<unknown>[], messages: RegExp) {
  for (const r of runs) if (r.status === "rejected") expect(String(r.reason)).toMatch(messages);
}

/**
 * Runs `first` and keeps its transaction open, just before the commit, until `second` is done or has had time to run into
 * it: for what the pairs above would only hit now and then. Returns how `second` ended.
 */
async function overlap(first: () => Promise<unknown>, second: () => Promise<unknown>): Promise<PromiseSettledResult<unknown>> {
  const db = await getDb();
  const { transaction } = db;
  let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
  db.transaction = ((run, config) => {
    db.transaction = transaction;
    return transaction(async (tx) => {
      const result = await run(tx);
      running ??= Promise.allSettled([second()]);
      await Promise.race([running, new Promise((done) => setTimeout(done, 300))]);
      return result;
    }, config);
  }) as DB["transaction"];
  try {
    await first();
  } finally {
    db.transaction = transaction;
  }
  return (await running!)[0];
}

test.beforeEach(async ({ browserName }) => {
  test.skip(browserName !== "chromium", "no browser involved: once is enough");
  // Connections opened beforehand, or the second transaction starts only after the first is done.
  const db = await getDb();
  await Promise.all([1, 2, 3, 4].map(() => db.execute(sql`select pg_sleep(0.05)`)));
});

test("RACE-1: two overlapping runs of one import add its entries once", async () => {
  // The second run is a second tab, or "try again" after a proxy gave up on an upload the server was still writing.
  const rows = Array.from({ length: 300 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, "0")},expense,Cash,EUR,1.00,Food,row ${i}`);
  const csv = ["date,type,wallet,currency,amount,category,note", ...rows].join("\n");
  for (let i = 0; i < TIMES; i++) {
    const user = await seedUser();
    await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    const runs = await Promise.all([runImport(user.id, csv), runImport(user.id, csv)]);
    expect((await listTransactions(user.id)).total).toBe(300);
    expect(runs.map((r) => [r.transactionsToAdd, r.duplicateTransactions]).sort((a, b) => a[0] - b[0])).toEqual([[0, 300], [300, 0]]);
  }
});

test("RACE-2: a category is removed while its repeating entries fall due: both finish", async () => {
  for (let i = 0; i < TIMES; i++) {
    const user = await seedUser();
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    const food = await categoryByName(user.id, "Food");
    const bills = await categoryByName(user.id, "Bills");
    const input = { walletId: cash.id, kind: "expense" as const, categoryId: food.id, amountMinor: 100, date: "2026-01-01" };
    for (let n = 0; n < 4; n++) await createRecurringEntry(user.id, input, { frequency: "daily" }, "2026-01-01");
    const [due] = await Promise.all([
      materializeDueRecurring(user.id, "2026-02-20"),
      deleteCategory(user.id, food.id, { moveToCategoryId: bills.id }),
    ]);
    expect(due).toEqual({ created: 200, paused: 0 });
    expect((await listTransactions(user.id, { categoryId: bills.id })).total).toBe(204);
    expect((await listCategories(user.id)).some((c) => c.id === food.id)).toBe(false);
  }
});

test("RACE-2: two tags are merged into each other at once: one is left, on every entry", async () => {
  for (let i = 0; i < TIMES; i++) {
    const user = await seedUser();
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    for (const tags of [["trip"], ["travel"], ["trip", "travel"]]) {
      await seedEntry(user.id, { walletId: cash.id, kind: "expense", category: "Food", amountMinor: 100, date: "2026-01-01", tags });
    }
    const [a, b] = await listTags(user.id);
    const runs = await Promise.allSettled([renameTag(user.id, a.id, { name: b.name }), renameTag(user.id, b.id, { name: a.name })]);
    // The one that comes second finds its tag gone; never a database error.
    for (const r of runs) if (r.status === "rejected") expect(String(r.reason)).toContain("Tag not found.");
    expect((await listTags(user.id)).map((t) => t.transactionCount)).toEqual([3]);
  }
});

test("RACE-2: an empty wallet is deleted while its repeating entries fall due: no database error", async () => {
  for (let i = 0; i < TIMES; i++) {
    const user = await seedUser();
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    const food = await categoryByName(user.id, "Food");
    const input = { walletId: cash.id, kind: "expense" as const, categoryId: food.id, amountMinor: 100, date: "2026-01-01" };
    for (let n = 0; n < 3; n++) {
      const { transaction } = await createRecurringEntry(user.id, input, { frequency: "daily" }, "2026-01-01");
      await deleteTransaction(user.id, transaction.id);
    }
    const [due, deleted] = await Promise.allSettled([materializeDueRecurring(user.id, "2026-02-20"), deleteWallet(user.id, cash.id)]);
    // Either the entries come first and the wallet stays, or the wallet goes and its rules with it.
    if (deleted.status === "rejected") expect(String(deleted.reason)).toContain("This wallet has transactions");
    if (due.status === "rejected") expect(String(due.reason)).toContain("not found");
    expect(await listWallets(user.id)).toHaveLength(deleted.status === "rejected" ? 1 : 0);
  }
});

test("RACE-5: a wallet group added twice at once is stored once", async () => {
  for (let i = 0; i < TIMES; i++) {
    const user = await seedUser();
    const runs = await Promise.allSettled([createWalletGroup(user.id, { name: "Side" }), createWalletGroup(user.id, { name: "side" })]);
    expectOnlyMessages(runs, /You already have a group called/);
    expect((await listWalletGroups(user.id)).filter((g) => g.name.toLowerCase() === "side")).toHaveLength(1);
  }
});

test("RACE-3: something is saved while its wallet, its group or itself is deleted: the loser gets a message", async () => {
  for (let i = 0; i < TIMES * 2; i++) {
    const user = await seedUser();
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR" });
    const spare = await seedWallet(user.id, { name: "Spare", currency: "EUR" });
    const side = await createWalletGroup(user.id, { name: "Side" });
    const food = (await categoryByName(user.id, "Food")).id;
    const entry = { walletId: cash.id, kind: "expense" as const, categoryId: food, amountMinor: 100, date: "2026-01-01" };
    const saved = await createTransaction(user.id, entry);
    const move = { fromWalletId: cash.id, toWalletId: bank.id, amountMinor: 100, date: "2026-01-01" };
    const transfer = await createTransfer(user.id, move);

    // Sometimes the delete starts first, sometimes the save.
    const pair = (save: () => Promise<unknown>, remove: () => Promise<unknown>) =>
      Promise.allSettled(i % 2 ? [remove(), save()] : [save(), remove()]);
    expectOnlyMessages(
      await pair(() => createTransaction(user.id, { ...entry, walletId: spare.id }), () => deleteWallet(user.id, spare.id)),
      /Wallet not found|This wallet has transactions/,
    );
    expectOnlyMessages(
      await pair(() => createWallet(user.id, { name: "New", currency: "EUR", initialBalanceMinor: 0, groupId: side.id }), () => deleteWalletGroup(user.id, side.id)),
      /Group not found|still has wallets/,
    );
    expectOnlyMessages(
      await pair(() => updateTransaction(user.id, saved.id, { ...entry, tags: ["trip"] }), () => deleteTransaction(user.id, saved.id)),
      /Transaction not found/,
    );
    const edits = await pair(() => updateTransfer(user.id, transfer.id, { ...move, amountMinor: 200 }), () => deleteTransfer(user.id, transfer.id));
    expectOnlyMessages(edits, /Transfer not found/);
    expect((await listTransactions(user.id, { kind: "transfer" })).total).toBe(0);
  }
});

test("WEB-12: the account is deleted while other tabs save entries: at once, not after a chain of deadlocks", async () => {
  // Postgres lets a deadlock stand for a second, then `db.transaction` runs the loser again: count those runs.
  const db = await getDb();
  const { transaction } = db;
  let calls = 0;
  let runs = 0;
  db.transaction = ((run, config) => {
    calls++;
    return transaction((tx) => {
      runs++;
      return run(tx);
    }, config);
  }) as DB["transaction"];
  try {
    for (let i = 0; i < TIMES; i++) {
      const user = await seedUser();
      const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
      const food = (await categoryByName(user.id, "Food")).id;
      const entry = { walletId: cash.id, kind: "expense" as const, categoryId: food, amountMinor: 100, date: "2026-01-01", tags: ["trip", "fun"] };
      const tabs = [1, 2, 3, 4].map(async () => {
        for (let n = 0; n < 10; n++) await createTransaction(user.id, entry);
      });
      const saves = Promise.allSettled(tabs);
      await deleteAccount(user.id, { currentPassword: user.password, confirmUsername: user.username });
      expectOnlyMessages(await saves, /Category not found|Wallet not found/);
    }
  } finally {
    db.transaction = transaction;
  }
  expect(runs).toBe(calls);
});

test.describe("a category turns from expense into income while expenses are put into it", () => {
  /** Every entry's kind next to its category's: they must agree. */
  const kinds = async (userId: number) => {
    const of = new Map((await listCategories(userId)).map((c) => [c.id, c.kind]));
    return (await listTransactions(userId)).items.map((t) => [t.kind, of.get(t.categoryId!)]);
  };

  test("R2-SRV-5: by removing another category into it: that is refused", async () => {
    const user = await seedUser();
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    await seedEntry(user.id, { walletId: cash.id, kind: "expense", category: "Food", amountMinor: 100, date: "2026-01-01" });
    const food = await categoryByName(user.id, "Food");
    const bills = await categoryByName(user.id, "Bills");
    const removal = await overlap(
      () => changeCategoryKind(user.id, bills.id, { kind: "income" }),
      () => deleteCategory(user.id, food.id, { moveToCategoryId: bills.id }),
    );
    expectOnlyMessages([removal], /Choose another expense category/);
    expect(await kinds(user.id)).toEqual([["expense", "expense"]]);
  });

  test("RACE-6: by an import: its expenses get an expense category", async () => {
    const user = await seedUser();
    await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    const bills = await categoryByName(user.id, "Bills");
    const csv = "date,type,wallet,currency,amount,category,note\n2026-01-01,expense,Cash,EUR,1.00,Bills,power";
    const run = await overlap(() => changeCategoryKind(user.id, bills.id, { kind: "income" }), () => runImport(user.id, csv));
    expect(run).toMatchObject({ status: "fulfilled", value: { imported: true } });
    expect(await kinds(user.id)).toEqual([["expense", "expense"]]);
  });
});

test("RACE-7: one name in two spellings is given to two categories at once: the second is refused", async () => {
  const user = await seedUser();
  const pets = await createCategory(user.id, { name: "Pets", kind: "expense" });
  // The unique index tells the spellings apart; the check that does not reads the categories there are.
  const add = (name: string) => createCategory(user.id, { name, kind: "expense" });
  for (const second of [await overlap(() => add("Garden"), () => add("garden")), await overlap(() => add("House"), () => renameCategory(user.id, pets.id, { name: "house" }))]) {
    expect(String(second.status === "rejected" && second.reason)).toMatch(/You already have an expense category called/);
  }
  const names = (await listCategories(user.id)).map((c) => c.name);
  expect(names.filter((n) => /^(garden|house|pets)$/i.test(n)).sort()).toEqual(["Garden", "House", "Pets"]);
});

test("RACE-8: a category is added while an import that names it runs: the import uses it", async () => {
  const user = await seedUser();
  const csv = "date,type,wallet,currency,amount,category\n2026-01-01,expense,Cash,EUR,1.00,Garden\n";
  const second = await overlap(() => createCategory(user.id, { name: "Garden", kind: "expense" }), () => runImport(user.id, csv));
  expect(second).toMatchObject({ status: "fulfilled", value: { imported: true, categoriesToCreate: [] } });
});

test("R2-SRV-7: an entry is saved with two tags while one is merged into the other: both finish", async () => {
  const user = await seedUser();
  const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  const food = (await categoryByName(user.id, "Food")).id;
  const entry = { walletId: cash.id, kind: "expense" as const, categoryId: food, amountMinor: 100, date: "2026-01-01" };
  // The merge has to come between two statements of the save, which it does in a third of the pairs or more.
  for (let i = 0; i < 12; i++) {
    const tags = [`trip ${i}`, `travel ${i}`];
    const saved = await createTransaction(user.id, { ...entry, tags: [tags[0]] });
    await createTransaction(user.id, { ...entry, tags: [tags[1]] });
    const trip = (await listTags(user.id)).find((t) => t.name === tags[0])!;
    const save = updateTransaction(user.id, saved.id, { ...entry, tags });
    if (i % 2) await new Promise((done) => setTimeout(done, 1));
    const [result] = await Promise.all([save, renameTag(user.id, trip.id, { name: tags[1] })]);
    expect(result.tags).toContain(tags[1]);
  }
});

test("R2-SRV-9: a wallet is reconciled while it moves to another group: it is still found", async () => {
  const user = await seedUser();
  const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  const side = await createWalletGroup(user.id, { name: "Side" });
  const reconciled = await overlap(
    () => updateWallet(user.id, cash.id, { name: "Cash", initialBalanceMinor: 0, groupId: side.id }),
    () => reconcileWallet(user.id, cash.id, { actualBalanceMinor: 500, date: "2026-01-01" }, { today: "2026-01-02" }),
  );
  expect(reconciled).toMatchObject({ status: "fulfilled", value: { differenceMinor: 500 } });
});

test.describe("reconciling a wallet adds the category Balance adjustment", () => {
  const start = async () => {
    const user = await seedUser();
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 10_000 });
    return { user, reconcile: () => reconcileWallet(user.id, cash.id, { actualBalanceMinor: 9_000, date: "2026-01-01" }, { today: "2026-01-02" }) };
  };

  test("R3-4: while an import that names it runs: the import uses it", async () => {
    const { user, reconcile } = await start();
    const csv = "date,type,wallet,currency,amount,category,note\n2026-03-01,expense,Cash,EUR,5.00,Balance adjustment,from a file";
    expect(await overlap(reconcile, () => runImport(user.id, csv))).toMatchObject({ status: "fulfilled" });
    expect((await listTransactions(user.id)).total).toBe(2);
  });

  test("R3-4: while it is added by hand in another spelling: it is there once", async () => {
    const { user, reconcile } = await start();
    await overlap(reconcile, () => createCategory(user.id, { name: "balance adjustment", kind: "expense" }));
    expect((await listCategories(user.id)).filter((c) => c.kind === "expense" && /^balance adjustment$/i.test(c.name))).toHaveLength(1);
  });
});
