import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { buildBackup, buildContext, buildTransactionsCsv } from "@/server/export";
import { previewImport, runImport } from "@/server/import";
import { expandUploads } from "@/server/import-upload";
import { listTags } from "@/server/tags";
import { createTransaction, listTransactions } from "@/server/transactions";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { createWallet, listWallets } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

// Bug sweep of 2026-12-24, import and export (docs/audits/2026-12-24-bug-sweep.md). One test per finding, by its ID.
// IMP-12, IMP-15 and PAGE-14 are in S24-IMP-panel.test.tsx. IMP-3 (RACE-4), IMP-4 (RACE-1), IMP-6 and PAGE-15 need a
// browser or a real Postgres: their tests are in e2e/.

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

const HEAD = "date,type,wallet,currency,amount,category,note";
const FULL_HEAD = `${HEAD},to_wallet,to_currency,to_amount,group,archived,kind,tags`;

describe("S24 IMP", () => {
  it("IMP-2: a row with more cells than the header (a comma without quotes) is refused, not read as another amount", async () => {
    const rows = [
      "2026-03-01,expense,Main,EUR,12,50,Food,Lunch",
      "2026-03-01,expense,Main,EUR,12,50,Food,", // no note: only the extra blank cell tells
      "2026-03-01,expense,Main,EUR,1,234.50,Food,Lunch",
      "2026-03-01,expense,Main,EUR,12.50,Food,Lunch, with Bob",
    ];
    const p = await previewImport(user.id, [HEAD, ...rows].join("\n"));
    expect(p.problems.map((x) => x.line)).toEqual([2, 3, 4, 5]);
    expect(p.problems[0].message).toContain('Put a cell that contains a comma in double quotes ("12,50")');
    // As spreadsheets write them: separators left out at the end of a row, and blank rows of any width.
    const fine = await previewImport(user.id, `${HEAD}\n2026-03-01,expense,Main,EUR,"12,50",Food\n,,,,,,,,,\n`);
    expect([fine.ok, fine.transactionsToAdd]).toEqual([true, 1]);
  });

  it("IMP-2: cells for a receiving wallet on an expense or income row are refused, not ignored", async () => {
    // The guide's full header over a hand-written row without the separators at its end, and a transfer typed as an expense.
    const rows = ["2026-03-01,expense,Main,EUR,12.50,Food,Lunch, with Bob", "2026-03-01,income,Main,EUR,12.50,Salary,,Savings,EUR,12.50"];
    const p = await previewImport(user.id, [FULL_HEAD, ...rows].join("\n"));
    expect(p.problems.map((x) => [x.line, x.message])).toEqual([
      [2, "to_wallet: Only a transfer has a receiving wallet; leave to_wallet empty."],
      [3, "to_wallet: Only a transfer has a receiving wallet; leave to_wallet, to_currency, to_amount empty."],
    ]);
  });

  it("IMP-5: a file that is not UTF-8 is refused by its name, and UTF-16 with a byte order mark is read", async () => {
    const text = `${HEAD}\r\n2026-01-02,expense,Café,EUR,12.50,Épicerie,crème\r\n`;
    const latin1 = new Uint8Array(Buffer.from(text, "latin1"));
    const zip = zipSync({ "a.csv": latin1, "b.csv": strToU8(text) });
    expect(expandUploads([{ name: "excel.csv", bytes: latin1 }, { name: "old.zip", bytes: zip }])).toEqual({
      ok: false,
      error: expect.stringMatching(/^“excel\.csv”, “old\.zip › a\.csv” are not saved as UTF-8 text.*“CSV UTF-8”/),
    });
    const littleEndian = Buffer.from(`\ufeff${text}`, "utf16le");
    for (const bytes of [littleEndian, Buffer.from(littleEndian).swap16()]) {
      const upload = expandUploads([{ name: "unicode.txt", bytes: new Uint8Array(bytes) }]);
      const p = await previewImport(user.id, upload.ok ? upload.files : []);
      expect([p.problems, p.walletsToCreate[0]?.name, p.categoriesToCreate[0]?.name]).toEqual([[], "Café", "Épicerie"]);
    }
  });

  it("IMP-7: the context file flags a wallet of an archived group, which an import cannot add to either", async () => {
    const group = await createWalletGroup(user.id, { name: "Business" });
    await createWallet(user.id, { name: "Company", currency: "EUR", initialBalanceMinor: 0, groupId: group.id });
    await archiveWalletGroup(user.id, group.id);
    expect((await buildContext(user.id)).wallets).toEqual([{ name: "Company", currency: "EUR", archived: true, group: "Business" }]);
  });

  it("IMP-8: a NUL character, which Postgres cannot store, is dropped from names, notes and tags", async () => {
    // The preview called such a file ready, and the confirmed import then failed.
    const row = "2026-01-02,expense,Ca\u0000sh,EUR,1,Fo\u0000od,lu\u0000nch,,,,Trip\u0000s,,,holi\u0000day";
    const r = await runImport(user.id, `${FULL_HEAD}\n${row}`);
    expect([r.imported, r.groupsToCreate]).toEqual([true, ["Trips"]]);
    expect((await listTransactions(user.id, {})).items).toEqual([
      expect.objectContaining({ walletName: "Cash", categoryId: user.cat("Food"), note: "lunch", tags: ["holiday"] }),
    ]);
  });

  it("IMP-9: the import announces and keeps apart the tags the database does, not those JavaScript would", async () => {
    // İ lower-cases to i in Postgres only; a Σ at the end of a word lower-cases to ς in JavaScript only.
    const names = ["İZİN", '"izin, İZİN"', "ΦΟΡΟΣ", "φορος", "Trip", "TRIP"];
    const rows = names.map((tag, i) => `2026-01-0${i + 1},expense,Cash,EUR,1,Food,x,,,,,,,${tag}`);
    const r = await runImport(user.id, [FULL_HEAD, ...rows].join("\n"));
    expect(r.tagsToCreate).toEqual(["İZİN", "ΦΟΡΟΣ", "φορος", "Trip"]);
    const counts = async (userId: number) => (await listTags(userId)).map((t) => [t.name, t.transactionCount]).sort();
    expect(await counts(user.id)).toEqual([["Trip", 2], ["İZİN", 2], ["ΦΟΡΟΣ", 1], ["φορος", 1]].sort());
    // A backup brings the same tags back.
    const bob = await makeUser(db, "bob@example.com");
    expect((await runImport(bob.id, JSON.stringify(await buildBackup(user.id)))).tagsToCreate.sort()).toEqual([...r.tagsToCreate].sort());
    expect(await counts(bob.id)).toEqual(await counts(user.id));
  });

  it("IMP-10: a blank first row is skipped like any other blank row", async () => {
    const row = "2026-01-02;expense;Cash;EUR;1,50;Food;x";
    for (const first of ["", ";;;;;;", "   ", '"";"";""']) {
      const p = await previewImport(user.id, `${first}\r\n${HEAD.replaceAll(",", ";")}\r\n${row}`);
      expect([p.problems, p.transactionsToAdd], JSON.stringify(first)).toEqual([[], 1]);
    }
    // The format is recognised below it too.
    const spendee = await previewImport(user.id, `,,,,,,\nDate,Wallet,Type,Category name,Amount,Currency,Note\n2026-01-02,Cash,Expense,Food,-1,EUR,x`);
    expect([spendee.format, spendee.ok]).toEqual(["spendee", true]);
  });

  it("IMP-11: half an emoji in a backup is stored as “\ufffd” and found again by a second import", async () => {
    const entry = { date: "2026-01-02", kind: "expense", walletId: 1, categoryId: 1, amountMinor: 100, note: "lunch \ud83c", tags: ["trip \ud83c"] };
    const backup = JSON.stringify({
      app: "expenses-tracker",
      version: 1,
      wallets: [{ id: 1, name: "Cash", currency: "EUR", initialBalanceMinor: 0 }],
      categories: [{ id: 1, name: "Food", kind: "expense" }],
      transactions: [entry],
      transfers: [],
    });
    expect((await runImport(user.id, backup)).imported).toBe(true);
    expect((await listTransactions(user.id, {})).items).toEqual([expect.objectContaining({ note: "lunch \ufffd", tags: ["trip \ufffd"] })]);
    expect((await previewImport(user.id, backup)).transactionsToAdd).toBe(0);
  });

  it("IMP-14: the exports of two months keep the whole starting balance of same-named wallets", async () => {
    const own = await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 10_000 });
    const other = await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 5_000 });
    const spend = (walletId: number, date: string) =>
      createTransaction(user.id, { walletId, kind: "expense", categoryId: user.cat("Food"), amountMinor: 100, date });
    await spend(own.id, "2026-01-10");
    await spend(other.id, "2026-02-10");
    const bob = await makeUser(db, "bob@example.com");
    for (const month of ["2026-01", "2026-02"]) {
      expect((await runImport(bob.id, await buildTransactionsCsv(user.id, { month }))).imported).toBe(true);
    }
    // One "Cash" in a CSV: 100 + 50 to start with, two entries of 1.
    expect((await listWallets(bob.id, { balanceOn: "2026-12-24" })).map((w) => w.balanceMinor)).toEqual([14_800]);
    // An export of one wallet still describes that wallet alone.
    expect(await buildTransactionsCsv(user.id, { walletId: other.id })).toContain(",wallet,Cash,EUR,50.00,");
  });

  it("IMP-16: more problems than a function call takes arguments are counted, not a crash", async () => {
    const file = (n: number, row: string) => [HEAD, ...Array<string>(n).fill(row)].join("\n");
    const p = await previewImport(user.id, [
      { name: "wrong layout.csv", text: file(45_000, "03/04/2026,expense,Cash,EUR,-1,,x") },
      { name: "good.csv", text: file(1, "2026-01-01,expense,Cash,EUR,1,Food,x") },
    ]);
    expect([p.problemCount, p.problems.length]).toEqual([135_000, 50]);
    expect((await previewImport(user.id, file(200_000, '"a"b'))).problemCount).toBe(200_000);
  });
});
