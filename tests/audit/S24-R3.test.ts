import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { previewImport } from "@/server/import";
import { makeUser, useFreshDb } from "../helpers";

// The third round: the review of what the second round fixed. R3-4 needs a real Postgres (e2e/overlapping.spec.ts), R3-5
// and R3-6 a browser (e2e/auth.spec.ts, rates, recurring and wallets).

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

const HEAD = "date,type,wallet,currency,amount,category,note";
const NOTE_FIRST = "date,type,wallet,currency,amount,note,category";
/** The header docs/IMPORTING.md shows. */
const FULL_HEAD = `${HEAD},to_wallet,to_currency,to_amount,group,archived,kind,tags`;
const problemsOf = async (header: string, row: string) => (await previewImport(user.id, `${header}\n${row}`)).problems.map((p) => p.message);

describe("amounts cut in two by a comma without quotes (next to R2-IMP-1)", () => {
  it("R3-1: the amount a transfer receives is refused too, in its own currency", async () => {
    for (const [row, whole] of [
      ["2026-03-06,transfer,Main,EUR,10,,,Cash,RON,49,75", '"49,75"'], // was stored as 49.00 RON in a group "75"
      ["2026-03-06,transfer,Main,EUR,250.00,,ATM,Cash,RON,1,234.50", '"1,234.50"'],
      ["2026-03-06,transfer,Main,JPY,1600,,,Cash,RON,49,75", '"49,75"'], // yen have no decimals, lei have
      ["2026-03-06,transfer,Main,EUR,10,,,Cash,,9,50", '"9,50"'], // no to_currency: the first wallet's
    ]) {
      const problems = await problemsOf(FULL_HEAD, row);
      expect(problems, row).toHaveLength(1);
      expect(problems[0], row).toMatch(/^to_amount: “[\d.]+” is followed by “[\d.]+” in the next column/);
      expect(problems[0], row).toContain(whole);
    }
  });

  it("R3-1: a real amount received is read", async () => {
    for (const row of [
      "2026-03-06,transfer,Main,EUR,10.00,,,Cash,RON,49.75,2,,,", // a group called 2, as the app writes it
      "2026-03-06,transfer,Main,EUR,10.00,,,Cash,JPY,1600,2,,,",
      "2026-03-06,transfer,Main,EUR,10.00,,,Cash,EUR,,,,,",
    ]) {
      expect(await problemsOf(FULL_HEAD, row), row).toEqual([]);
    }
    const sideBySide = "date,type,wallet,currency,to_wallet,to_currency,to_amount,amount"; // whichever comes first
    expect(await problemsOf(sideBySide, "2026-03-06,transfer,Main,EUR,Cash,RON,49,10")).toEqual([]);
  });

  it("R3-2: with the sign the app itself writes for the currency (lei, kr, zł)", async () => {
    for (const row of ["RON,12,50 lei,Food", "ron,12,50 LEI,Food", "SEK,12,50 kr,Food", "PLN,12,50 zł,Food", "CZK,12,50Kč,Food"]) {
      expect(await problemsOf(HEAD, `2026-03-01,expense,Main,${row}`), row).toHaveLength(1);
    }
  });

  it("R3-3: a whole amount before a text that cannot finish it is read", async () => {
    // 14.30 cannot follow a comma (12,14.30 is no amount), and DEC, DVD, PCS, lei and kr are not euros.
    for (const note of ["14.30", "24.12", "24 DEC", "2 DVD", "10 PCS", "50 lei", "3 kr"]) {
      expect(await problemsOf(NOTE_FIRST, `2026-03-01,expense,Main,EUR,12,${note},Food`), note).toEqual([]);
    }
  });

  it("R3-7: a cell in quotes is a cell of its own, not the rest of the amount", async () => {
    for (const row of ['"2026-03-01","expense","Main","EUR","12","747","Food"', '2026-03-01,expense,Main,EUR,12,"50",Food', '2026-03-01,expense,Main,EUR,"12",50,Food']) {
      expect(await problemsOf(NOTE_FIRST, row), row).toEqual([]);
    }
    expect(await problemsOf(HEAD, '2026-03-01,expense,Main,EUR,12,50,"Food"')).toHaveLength(1);
  });
});

describe("quotes after a space (next to R2-IMP-5)", () => {
  it("R3-8: text that only begins with a quoted word is read as it is written", async () => {
    const file = `${HEAD}\n2026-03-01,expense,Main,EUR,5.00,Food, "Lunch" with Bob\n2026-03-02,expense,Main,EUR,6.00,Food, 5" pipe\n2026-03-03,expense,Main,EUR,7.00,Food, "open`;
    const p = await previewImport(user.id, file);
    expect(p.problems.map((x) => x.message)).toEqual([]);
    expect(p.transactionsToAdd).toBe(3);
  });
});
