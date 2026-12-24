import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { previewImport } from "@/server/import";
import { makeUser, useFreshDb } from "../helpers";

// Bug sweep of 2026-12-24, import and export (docs/audits/2026-12-24-bug-sweep.md). One test per finding, by its ID.
// IMP-3 (RACE-4), IMP-4 (RACE-1), IMP-6 and PAGE-15 need a browser or a real Postgres: their tests are in e2e/.

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

const HEAD = "date,type,wallet,currency,amount,category,note";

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
    const rows = ["2026-03-01,expense,Main,EUR,12,50,Food,Lunch", "2026-03-01,income,Main,EUR,12.50,Salary,,Savings,EUR,12.50"];
    const p = await previewImport(user.id, [`${HEAD},to_wallet,to_currency,to_amount,group,archived,kind,tags`, ...rows].join("\n"));
    expect(p.problems.map((x) => [x.line, x.message])).toEqual([
      [2, "to_wallet: Only a transfer has a receiving wallet; leave to_wallet empty."],
      [3, "to_wallet: Only a transfer has a receiving wallet; leave to_wallet, to_currency, to_amount empty."],
    ]);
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
});
