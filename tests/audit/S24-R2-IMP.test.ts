import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { buildTransactionsCsv } from "@/server/export";
import { previewImport } from "@/server/import";
import { createTransaction } from "@/server/transactions";
import { createTransfer } from "@/server/transfers";
import { createWalletGroup } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

// The second round's review of the import and export fixes. R2-IMP-2 and R2-IMP-3 need a browser (e2e/import.spec.ts);
// R2-IMP-6 is a sentence in the guide.

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

const HEAD = "date,type,wallet,currency,amount,category,note";
/** The header docs/IMPORTING.md shows. */
const FULL_HEAD = `${HEAD},to_wallet,to_currency,to_amount,group,archived,kind,tags`;

describe("an amount cut in two by a comma without quotes, in a row no longer than the header (next to IMP-2)", () => {
  const problemsOf = async (header: string, row: string) => (await previewImport(user.id, `${header}\n${row}`)).problems.map((p) => p.message);

  it("R2-IMP-1: is refused, and for that, whichever column follows the amount", async () => {
    for (const [header, row, whole] of [
      [`${HEAD},tags`, "2026-03-01,expense,Main,EUR,12,50,Food,Lunch", '"12,50"'], // IMP-2's own row
      [`${HEAD},group`, "2026-03-01,income,Main,EUR,12,5,Salary,Lunch", '"12,5"'],
      [HEAD, "2026-03-01,expense,Main,EUR,12,50,Food", '"12,50"'], // no note
      [FULL_HEAD, "2026-03-01,expense,Main,EUR,12,50,Food", '"12,50"'],
      [FULL_HEAD, "2026-03-01,expense,Main,EUR,12,50,Food,Lunch", '"12,50"'], // Lunch would be the receiving wallet
      [FULL_HEAD, "2026-03-01,expense,Main,EUR,1,234.50,Food,Lunch", '"1,234.50"'],
      [FULL_HEAD, "2026-03-01,transfer,Main,EUR,12,50,,ATM,Cash", '"12,50"'],
      [FULL_HEAD, ",wallet,Main,EUR,-12,50", '"-12,50"'],
      ["date,type,wallet,currency,category,amount,note", "2026-03-01,expense,Main,KWD,Food,12,500", '"12,500"'], // as the note
      [FULL_HEAD, "2026-03-01,expense,Main,JPY,1,600,Food,Lunch", "(1600)"],
      [HEAD, "2026-03-01,expense,Main,EUR,1 234,50,Food", '"1 234,50"), or write a whole one with its decimals (1234.00)'],
      [HEAD, "2026-03-01,expense,Main,CHF,1'234,50,Food", '"1\'234,50"'],
      [HEAD, "2026-03-01,expense,Main,EUR,12,50 €,Food", '"12,50"'],
      [HEAD, "2026-03-01,expense,Main,EUR,12,50 EUR,Food", '"12,50"'],
    ]) {
      const problems = await problemsOf(header, row);
      expect(problems, row).toHaveLength(1);
      expect(problems[0], row).toMatch(/^amount: “[-\d ']+” is followed by “[\d.]+( €| EUR)?” in the next column/);
      expect(problems[0], row).toContain(whole);
    }
  });

  it("R2-IMP-1: a real amount before a number is not", async () => {
    for (const [header, row] of [
      [HEAD, "2026-03-01,expense,Main,EUR,12.00,50,"], // as the app writes it
      [HEAD, "2026-03-01,expense,Main,EUR,12,2026,"], // a category called 2026
      [HEAD, "2026-03-01,expense,Main,EUR,12,24 h gym,"],
      [HEAD, '2026-03-01,expense,Main,EUR,"12,50",50,'],
      [FULL_HEAD, "2026-03-01,expense,Main,JPY,500,401,,,,,,,,"], // yen have no decimals to write: the app's own row
      [HEAD, "2026-03-01,expense,Main,JPY,1,50"],
      [HEAD.replaceAll(",", ";"), "2026-03-01;expense;Main;EUR;12;50;"],
      ["date,type,wallet,currency,amount,to_amount,to_wallet,to_currency", "2026-03-01,transfer,Main,EUR,12,50,Cash,RON"],
      ["date,type,wallet,currency,amount,balance,category", "2026-03-01,expense,Main,EUR,12,50,Food"], // not a column of ours
    ]) {
      expect(await problemsOf(header, row), row).toEqual([]);
    }
  });
});

describe("the CSV of a wallet group (next to IMP-14)", () => {
  it("R2-IMP-4: the exports of two months describe a wallet outside the selected group alike", async () => {
    // Personal has Bank and Cash, Business its own Cash and Till. Personal is selected, and each month is exported.
    const business = await createWalletGroup(user.id, { name: "Business" });
    const bank = await createWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
    const cash = await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 10_000 });
    const there = async (name: string, initialBalanceMinor: number) =>
      (await createWallet(user.id, { name, currency: "EUR", initialBalanceMinor, groupId: business.id })).id;
    const [otherCash, till] = [await there("Cash", 5_000), await there("Till", 700)];
    await there("Till", 30); // a second one, which no transfer names
    await createTransaction(user.id, { walletId: cash.id, kind: "expense", categoryId: user.cat("Food"), amountMinor: 100, date: "2026-01-10" });
    for (const toWalletId of [otherCash, till]) await createTransfer(user.id, { fromWalletId: bank.id, toWalletId, amountMinor: 700, date: "2026-02-10" });
    const files = await Promise.all(
      ["2026-01", "2026-02"].map(async (month) => ({ name: `${month}.csv`, text: await buildTransactionsCsv(user.id, { groupId: bank.groupId, month }) })),
    );
    const described = (name: string) => files.map((f) => f.text.split("\r\n").find((l) => l.startsWith(`,wallet,${name},`))?.split(",")[4]);
    expect(described("Cash")).toEqual(["100.00", "100.00"]);
    expect(described("Till")).toEqual([undefined, "7.30"]);
    const bob = await makeUser(db, "bob@example.com");
    expect((await previewImport(bob.id, files)).problems.map((p) => p.message)).toEqual([]);
  });
});

describe("quotes in a CSV", () => {
  it("R2-IMP-5: a cell in double quotes after a space is read, not refused with the advice to use double quotes", async () => {
    const p = await previewImport(user.id, `${HEAD}\n2026-03-01, expense, Main, EUR, "12,50", Food, "Lunch, with Bob"`);
    expect(p.problems.map((x) => x.message)).toEqual([]);
    expect(p.transactionsToAdd).toBe(1);
  });
});
