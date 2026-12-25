// Bug sweep 2026-12-24 (STMT): the Statement Importer's own readers and its checks of Claude's answers. One test per
// finding, named by its ID. Every statement is invented.
import { describe, expect, it } from "vitest";
import { card, file, ing, ingBusiness, loadCore, loadPage, pdfPage, plain, revIn, revolutPage, revOut, type Any } from "./S24-STMT-page";

const core = loadCore();
const revolut = (...pages: Any[][]) => core.parseRevolut(pages.map((p) => core.pdfLines(p)));
const offered = (r: Any) => plain(r.statements.flatMap((s: Any) => s.rows.map((x: Any) => [x.date, x.direction, x.amount, x.description])));

describe("the readers", () => {
  it("STMT-2: an account Revolut closed by moving it to another entity keeps its own payments", () => {
    // Revolut's e-money copy of the bank account (every payment is in the bank statement too) is still left out …
    const copy = revolutPage("EUR", ["€0.00", "€20.00", "€20.00", "€0.00"], [revIn("Nov 3, 2026", "Top-up", "€20.00", "€20.00"), revOut("Nov 3, 2026", "Lidl", "€20.00", "€0.00")], "Revolut Payments UAB");
    const bank = revolutPage("EUR", ["€50.00", "€20.00", "€0.00", "€30.00"], [revOut("Nov 3, 2026", "Lidl", "€20.00", "€30.00")]);
    expect(offered(revolut(copy, bank))).toEqual([["2026-11-03", "out", "20.00", "Lidl"]]);
    // … and when the bank account was opened and emptied in the period too, one of the two stays.
    const emptied = revolutPage("EUR", ["€0.00", "€20.00", "€20.00", "€0.00"], [revIn("Nov 1, 2026", "Payment from ACME", "€20.00", "€20.00"), revOut("Nov 3, 2026", "Lidl", "€20.00", "€0.00")]);
    expect(offered(revolut(copy, emptied))).toEqual([["2026-11-01", "in", "20.00", "Payment from ACME"], ["2026-11-03", "out", "20.00", "Lidl"]]);
    // An old entity's account: opened at 0, emptied into the new one on the day that one opened. Nothing is repeated.
    const moved = revolut(
      revolutPage("EUR", ["€0.00", "€300.00", "€300.00", "€0.00"], [
        revIn("Jan 5, 2020", "Payment from Ion Popescu", "€300.00", "€300.00"),
        revOut("Feb 7, 2020", "Lidl", "€120.00", "€180.00"),
        revOut("Mar 9, 2020", "Aldi", "€80.00", "€100.00"),
        revOut("Jul 1, 2020", "Balance migration to another region or legal entity", "€100.00", "€0.00"),
      ], "Revolut Ltd"),
      revolutPage("EUR", ["€0.00", "€40.00", "€100.00", "€60.00"], [
        revIn("Jul 1, 2020", "Balance migration from another region or legal entity", "€100.00", "€100.00"),
        revOut("Aug 2, 2020", "Penny", "€40.00", "€60.00"),
      ], "Revolut Payments UAB"),
    );
    expect(offered(moved)).toEqual(expect.arrayContaining([["2020-02-07", "out", "120.00", "Lidl"], ["2020-03-09", "out", "80.00", "Aldi"]]));
    expect(plain(moved.notes)).toEqual([]); // "… repeats the bank account's payments and was left out."
  });

  it("STMT-10: a Revolut payee whose name starts with three capitals is a payment, not a pocket", () => {
    const r = revolut(revolutPage("RON", ["100.00 RON", "90.00 RON", "0.00 RON", "10.00 RON"], [
      revOut("Nov 2, 2026", "To ANA POPESCU", "50.00 RON", "50.00 RON"),
      revOut("Nov 3, 2026", "To DHL Express", "30.00 RON", "20.00 RON"),
      revOut("Nov 4, 2026", "To RON Holiday", "10.00 RON", "10.00 RON"),
    ]));
    const left = plain(r.statements[0].rows.map((x: Any) => [x.description, x.leftOut !== null]));
    expect(left).toEqual([["To ANA POPESCU", false], ["To DHL Express", false], ["To RON Holiday", true]]);
  });

  it("STMT-19: a Wise PDF reference that wraps onto a line starting with a date does not become the row's date", () => {
    const page = pdfPage([
      [[42, "EUR statement"]], [[42, "1 November 2026 [GMT+02:00] - 30 November 2026 [GMT+02:00]"]], [[42, "Account Holder"]], [[42, "Ion Popescu"]],
      [[42, "Description"], [387, "Incoming"], [454, "Outgoing"], [527, "Amount"]],
      [[42, "Received money from Maria Pop with reference rent for"], [387, "500.00"], [527, "1,500.00"]],
      [[42, "1 October 2026 and heating"]],
      [[42, "5 November 2026"], [150, "Transaction: TRANSFER-1"], [300, "Reference: rent for 1 October 2026 and heating"]],
    ]);
    const [row] = core.parseWisePdf([core.pdfLines(page)], "statement_111111_EUR_2026-11-01_2026-11-30.pdf").statements[0].rows;
    expect(row).toMatchObject({ date: "2026-11-05", amount: "500.00", direction: "in" });
    expect(row.description).toContain("1 October 2026 and heating");
  });

  it("STMT-20: ING Business: words in a payment's text neither date it nor make it a card payment", () => {
    const text = ingBusiness(
      ["02.11.2026", "-150,00", "POS purchase", "", "Card No: 1234 Date: 01-11-2026 OFFICE DEPOT", "850,00"],
      ["04.11.2026", "-50,00", "Outgoing payment", "Ion Popescu", "Invoice 12 Date: 15-01-2026", "800,00"],
      ["05.11.2026", "-100,00", "Outgoing payment", "Ion Popescu", "deposit to savings", "700,00"],
    );
    const rows = core.parseKnownText(text, "ING.Accounts.history(CSV)_x.csv").statements[0].rows;
    expect(plain(rows.map((r: Any) => [r.date, r.card]))).toEqual([["2026-11-01", true], ["2026-11-04", false], ["2026-11-05", false]]);
  });

  it("STMT-23: a lone quote in a payment's text does not swallow the payments after it", () => {
    const business = ingBusiness(
      ["02.11.2026", "-150,00", "Outgoing payment", "DEPOT", 'pipe 12" x 3', "850,00"],
      ["04.11.2026", "-50,00", "Outgoing payment", "Ion Popescu", "Invoice 12", "800,00"],
      ["05.11.2026", "-100,00", "Outgoing payment", "Ion Popescu", 'pipe 14"', "700,00"],
    );
    expect(plain(core.parseKnownText(business, "x.csv").statements[0].rows.map((r: Any) => r.amount))).toEqual(["150.00", "50.00", "100.00"]);
    const home = ing("Ion Popescu", card("2026-11-02", "10,00", 'BAR "LA MIHAI'), card("2026-11-03", "20,00", "MEGA"));
    expect(plain(core.parseKnownText(home, "x.csv").statements[0].rows.map((r: Any) => r.merchant))).toEqual(['BAR "LA MIHAI', "MEGA"]);
  });
});

describe("what Claude is asked and answers", () => {
  it("STMT-24: every piece after the first of a statement too large for one request says what its columns are", async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `${String((i % 28) + 1).padStart(2, "0")}.10.2026;SHOP ${i};-1,00;x`);
    const P = loadPage({ limits: { maxPromptBytes: 10_000 }, claude: () => ({ account: { currency: "RON" }, transactions: [] }) });
    await P.drop(file("bank.csv", ["Bank X", "Account 12345", "Date;Payee;Amount;Ref", ...lines].join("\n")));
    const header = "for column names only (do not extract rows from them):\n<<<\nBank X\nAccount 12345\nDate;Payee;Amount;Ref\n>>>";
    expect(P.calls.length).toBeGreaterThan(1);
    expect(P.calls.map((c: Any) => c.prompt.includes(header))).toEqual(P.calls.map((_: Any, i: number) => i > 0));
  });

  it("STMT-17: a row that carries an amount in the account's currency is booked with that amount", () => {
    const row = (o: Any) => ({ date: "2026-10-03", description: "Hotel", merchant: "Hotel", amount: "25.00", direction: "out", currency: "USD", accountAmount: "120.55", counterparty: null, ...o });
    const read = core.readExtraction({ account: { currency: "RON" }, transactions: [row({}), row({ currency: null }), row({ currency: "RON" })] });
    const settled = core.settleStatement(read.account, read.rows);
    expect(plain(settled.rows.map((r: Any) => r.minor))).toEqual([12055, 12055, 12055]);
  });

  it("STMT-18: a listed category Claude names is used even when its answer leaves out the kind", async () => {
    const P = loadPage({ claude: () => ({ suggestions: [{ index: 0, category: "Food", confidence: 0.9, reason: "supermarket" }, { index: 1, category: "Food", kind: "Expense", confidence: 0.9, reason: "supermarket" }] }) });
    await P.settle();
    P.config(["A · RON"], ["Food", "Other"], ["Salary"]);
    await P.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "50,00", "MEGA"), card("2026-10-10", "70,00", "LIDL"))));
    expect(plain(P.allRows().map((r: Any) => [r.category, r.status]))).toEqual([["Food", "suggested"], ["Food", "suggested"]]);
  });
});
