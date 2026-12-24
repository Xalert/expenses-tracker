// Bug sweep 2026-12-24, round 2 (R2-STMT): what the fixes of round 1 to the Statement Importer got wrong or left open. One
// test per finding, named by its ID, driven through the page's own handlers and, where money is concerned, the app's import.
// Every statement is invented.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { runImport } from "@/server/import";
import { listWallets } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";
import { file, ingBusiness, loadPage, pdfPage, plain, revolutPage, revOut, type Any } from "./S24-STMT-page";

type Line = [number, string][];

let db: DB, accounts = 0;
beforeEach(async () => { db = await useFreshDb(); });
/** Give every open row a category, import the CSV into a new account and return each wallet's balance. */
const imported = async (P: Any) => {
  P.allRows().filter((r: Any) => r.include && P.rowProblem(r)).forEach((r: Any) => P.change(r, "category", r.direction === "in" ? "Salary" : "Food"));
  expect(plain(P.blockers())).toEqual([]);
  const u = await makeUser(db, `user${++accounts}@x.ro`);
  await runImport(u.id, P.buildCsv(true));
  return Object.fromEntries((await listWallets(u.id, { balanceOn: "2026-12-31" })).map((w) => [w.name, w.balanceMinor]));
};

describe("Revolut", () => {
  // The layout of the first version's fixture (commit 3062002): the e-money account prints every card payment, and next to
  // it the line that moves the money in from the bank account.
  const page = (product: string, sums: string[], rows: Line[]) => pdfPage([
    [[418, "RON Statement"]], [[514, "Revolut Bank UAB"]], [[40, "ION POPESCU"], [353, "IBAN"], [385, "RO00REVO0000000000000002"]], [[40, "Balance summary"]],
    [[43, "Product"], [253, "Opening balance"], [335, "Money out"], [417, "Money in"]],
    [[43, product], [253, sums[0]], [335, sums[1]], [417, sums[2]], [535, sums[3]]],
    [[40, "Account transactions from October 1, 2026 to October 31, 2026"]],
    [[43, "Date"], [125, "Description"], [335, "Money out"], [417, "Money in"], [526, "Balance"]], ...rows]);
  const paid = (date: string, what: string, amount: string, balance: string): Line[] => [[[43, date], [125, what], [335, amount + " RON"], [535, balance + " RON"]], [[125, "Card: 123456******7890"]]];
  const got = (date: string, what: string, amount: string, balance: string): Line[] => [[[43, date], [125, what], [417, amount + " RON"], [535, balance + " RON"]]];

  const payments = [["Oct 3, 2026", "Example Market", "50.00", "950.00"], ["Oct 4, 2026", "Lidl", "20.00", "930.00"], ["Oct 5, 2026", "OMV", "200.00", "730.00"]];
  /** The e-money account: each payment, and the line that brings its money in from the bank account. */
  const passed = payments.flatMap(([d, w, a]) => [...paid(d, w, a, "0.00"), ...got(d, "Revolut Bank UAB", a, a)]);
  const refund = [...got("Oct 9, 2026", "Refund from Lidl", "5.00", "5.00"), ...paid("Oct 9, 2026", "Revolut Bank UAB", "5.00", "0.00")];
  /** Import these statements of one PDF; → [day, kind, amount] of every record, and the note on the card. */
  const offered = async (...pages: Any[][]) => {
    const P = loadPage({ pdfs: { rev: pages } });
    P.config(["R · RON"], ["Food"], ["Salary"]);
    await P.drop(file("rev.pdf", "pdf:rev"));
    P.pickWallet("rev.pdf", "R · RON");
    await imported(P);
    return { records: P.records().map((r: string[]) => [r[0], r[1], r[4]].join(" ")), note: plain(P.S.files[0].notes).join() };
  };
  const spent = ["2026-10-03 expense 50.00", "2026-10-04 expense 20.00", "2026-10-05 expense 200.00"];

  it("R2-STMT-1: a refund that passes through the e-money account does not bring every payment in twice", async () => {
    const got1 = await offered(page("Account (E-Money)", ["0.00 RON", "275.00 RON", "275.00 RON", "0.00 RON"], [...passed, ...refund]),
      page("Account (Current Account)", ["1,000.00 RON", "270.00 RON", "5.00 RON", "735.00 RON"], [...payments.flatMap(([d, w, a, b]) => paid(d, w, a, b)), ...got("Oct 9, 2026", "Refund from Lidl", "5.00", "735.00")]));
    expect(got1.records).toEqual([...spent, "2026-10-09 income 5.00"]);
  });

  it("R2-STMT-1: a month in which only a refund passed through brings it in once", async () => {
    const got1 = await offered(page("Account (E-Money)", ["0.00 RON", "5.00 RON", "5.00 RON", "0.00 RON"], refund),
      page("Account (Current Account)", ["100.00 RON", "0.00 RON", "5.00 RON", "105.00 RON"], got("Oct 9, 2026", "Refund from Lidl", "5.00", "105.00")));
    expect(got1.records).toEqual(["2026-10-09 income 5.00"]);
  });

  it("R2-STMT-1: one payment the e-money account dates a day later does not bring the others in twice, and the card says so", async () => {
    const later = passed.map((l) => (l[0][1] === "Oct 5, 2026" ? [[l[0][0], "Oct 6, 2026"], ...l.slice(1)] as Line : l));
    const got1 = await offered(page("Account (E-Money)", ["0.00 RON", "270.00 RON", "270.00 RON", "0.00 RON"], later),
      page("Account (Current Account)", ["1,000.00 RON", "270.00 RON", "0.00 RON", "730.00 RON"], payments.flatMap(([d, w, a, b]) => paid(d, w, a, b))));
    expect(got1.records).toEqual(spent);
    expect(got1.note).toContain("1 of its payments is not there with the same date and amount");
  });

  it("R2-STMT-1: a bank account that opens and closes at 0 as well is the one that stays, also when it is printed first", async () => {
    const got1 = await offered(page("Account (Current Account)", ["0.00 RON", "270.00 RON", "270.00 RON", "0.00 RON"], [...got("Oct 1, 2026", "Payment from Ion Popescu", "270.00", "270.00"), ...payments.flatMap(([d, w, a]) => paid(d, w, a, "0.00"))]),
      page("Account (E-Money)", ["0.00 RON", "270.00 RON", "270.00 RON", "0.00 RON"], passed));
    expect(got1.records).toEqual(["2026-10-01 income 270.00", ...spent]);
  });

  it("R2-STMT-1: an account emptied into another Revolut company's stays, also when the same amount was spent there that day", async () => {
    const got1 = await offered(page("Account (E-Money)", ["0.00 RON", "50.00 RON", "50.00 RON", "0.00 RON"], [...got("Oct 3, 2026", "Payment from Maria Pop", "50.00", "50.00"), ...paid("Oct 9, 2026", "Revolut Bank UAB", "50.00", "0.00")]),
      page("Account (Current Account)", ["0.00 RON", "50.00 RON", "50.00 RON", "0.00 RON"], [...got("Oct 9, 2026", "Revolut Payments UAB", "50.00", "50.00"), ...paid("Oct 9, 2026", "Chirie", "50.00", "0.00")]));
    expect(got1.records).toEqual(["2026-10-03 income 50.00", "2026-10-09 expense 50.00", "2026-10-09 income 50.00", "2026-10-09 expense 50.00"]);
  });

  it("R2-STMT-6: a payee whose first word is some other currency's code is a payment, not a pocket", async () => {
    const payees = ["To SOS Satele Copiilor", "To ALL SPORTS SRL", "To TOP Fitness", "To BOB Marley"];
    const P = loadPage({ pdfs: { rev: [revolutPage("RON", ["100.00 RON", "50.00 RON", "0.00 RON", "50.00 RON"], [
      ...payees.map((p, i) => revOut("Nov 2, 2026", p, "10.00 RON", `${90 - 10 * i}.00 RON`)), revOut("Nov 3, 2026", "To RON Holiday", "10.00 RON", "50.00 RON")])] } });
    P.config(["A · RON"], ["Food"]);
    await P.drop(file("rev.pdf", "pdf:rev"));
    expect(P.allRows().map((r: Any) => [r.description, r.include])).toEqual([...payees.map((p) => [p, true]), ["To RON Holiday", false]]);
  });

  it("R2-STMT-13: a payment whose detail lines are printed on the next page is offered once", async () => {
    const details: Line[] = [[[120, "Transaction Id: 11111111-0000-4000-8000-000000000001"]], [[120, "To: Maria Pop, RO00REVO0000000000000009"]], [[120, "Reference: rent"]]];
    const cols: Line = [[40, "Date"], [120, "Description"], [360, "Money out"], [440, "Money in"], [520, "Balance"]];
    const row = revOut("Nov 3, 2026", "To Maria Pop", "€20.00", "€80.00"), next = revOut("Nov 4, 2026", "Lidl", "€5.00", "€75.00");
    const P = loadPage({ pdfs: {
      whole: [revolutPage("EUR", ["€100.00", "€20.00", "€0.00", "€80.00"], [row, ...details])],
      cut: [revolutPage("EUR", ["€100.00", "€25.00", "€0.00", "€75.00"], [row]), pdfPage([[[40, "EUR Statement"]], cols, ...details, next])],
    } });
    P.config(["E · EUR"], ["Food"]);
    await P.drop(file("october.pdf", "pdf:whole")); await P.drop(file("november.pdf", "pdf:cut"));
    expect(P.allRows().map((r: Any) => [P.fileOf(r).name, r.minor, r.include])).toEqual([["october.pdf", 2000, true], ["november.pdf", 2000, false], ["november.pdf", 500, true]]);
    // and so does the amount of the other currency
    const usd = pdfPage([[[40, "EUR Statement"]], cols, [[360, "$22.00"]], [[120, "Card: 123456******7890"]], next]);
    const Q = loadPage({ pdfs: { usd: [revolutPage("EUR", ["€100.00", "€25.00", "€0.00", "€75.00"], [revOut("Nov 3, 2026", "Shop New York", "€20.00", "€80.00")]), usd] } });
    await Q.drop(file("usd.pdf", "pdf:usd"));
    expect(Q.allRows().map((r: Any) => r.note)).toEqual(["Shop New York (22.00 USD)", "Lidl"]);
  });
});

describe("the readers", () => {
  it("R2-STMT-5: a quote that opens a cell and never closes does not lose the payments after it", async () => {
    const names = ['"MAMA SI COPILUL', '"Casa" SRL', '"Casa ""Ion"""', "Lidl", '"Penny\nOradea"', '"Bolt'];   // the first and the last: cut off by the bank before their closing quote
    const P = loadPage();
    P.config(["A · RON"], ["Food"]);
    await P.drop(file("a.csv", ingBusiness(...names.map((who, i) => [`0${i + 1}.11.2026`, `-${i + 1}0,00`, "Outgoing payment", who, "x", `${900 - 10 * i},00`] as [string, string, string, string, string, string]))));
    expect(P.allRows().map((r: Any) => [r.minor, r.merchant])).toEqual([[1000, '"MAMA SI COPILUL'], [2000, "Casa SRL"], [3000, 'Casa "Ion"'], [4000, "Lidl"], [5000, "Penny Oradea"], [6000, '"Bolt']]);
  });
});
