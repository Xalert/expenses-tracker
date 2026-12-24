// Bug sweep 2026-12-24, round 2 (R2-STMT): what the fixes of round 1 to the Statement Importer got wrong or left open. One
// test per finding, named by its ID, driven through the page's own handlers and, where money is concerned, the app's import.
// Every statement is invented.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { runImport } from "@/server/import";
import { listWallets } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";
import { card, file, ing, ingBusiness, inn, loadPage, mockDb, out, pdfPage, plain, revIn, revolutPage, revOut, wise, type Any } from "./S24-STMT-page";

type Line = [number, string][];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wait for `done`, at most a second. */
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await wait(10); };
const click = (dataset: Record<string, string>, id = "") => ({ target: { closest: () => ({ id, dataset }) } });

/** A row and an account as Claude copies them from a statement. */
const read = (date: string, merchant: string, amount: string, direction = "out", currency = "RON") => ({ date, description: merchant, merchant, amount, direction, currency, accountAmount: null, counterparty: null });
const account = (identifier: string | null, o: Any = {}) => ({ name: "Ion Popescu", identifier, currency: "RON", bank: "Banca X", periodFrom: null, periodTo: null, ...o });
/** Claude: the answer for each file by its name, and one category for every row it is asked about. */
const claude = (answers: Record<string, Any>, category: string | null = null) => (prompt: string) => {
  if (prompt.startsWith("You assign")) return { suggestions: category ? prompt.split("\n").filter((l) => /^\d+ \| (in|out) \| /.test(l)).map((l) => ({ index: Number(l.split(" | ")[0]), category, kind: "expense", confidence: 0.9, reason: "x" })) : [] };
  return answers[/^Source file: (.+)$/m.exec(prompt)![1]];
};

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

describe("statements that share rows", () => {
  /** What is ticked: "<statement>: <merchant>". */
  const ticked = (P: Any) => P.allRows().filter((r: Any) => r.include).map((r: Any) => `${P.fileOf(r).name}: ${r.merchant}`).sort();
  /** ING Romania's CSV prints the bank and the holder and no account number: every account of Ion's looks the same. */
  const ion = (...rows: string[][]) => ing("Ion Popescu", ...rows);
  const lidl = card("2026-10-03", "20,00", "LIDL", "980,00"), omv = card("2026-10-05", "30,00", "OMV", "950,00");

  it("R2-STMT-2: two accounts the user gave different wallets do not hide each other's payments", async () => {
    const P = loadPage({ claude: claude({
      "card1.txt": { account: account(null), transactions: [read("2026-10-03", "STB Bilet", "3.00"), read("2026-10-05", "Lidl", "20.00")] },
      "card2.txt": { account: account(null), transactions: [read("2026-10-03", "Metrorex", "3.00"), read("2026-10-06", "Penny", "25.00")] } }) });
    await P.settle();
    P.config(["A · RON", "B · RON"], ["Food"], ["Salary"]);
    await P.drop(file("card1.txt", "one")); await P.drop(file("card2.txt", "two two"));
    P.pickWallet("card1.txt", "A · RON"); P.pickWallet("card2.txt", "B · RON");
    expect(await imported(P)).toEqual({ A: -2300, B: -2800 });
  });

  it("R2-STMT-2: when one of three statements changes wallet, the two that stay offer their payment once", async () => {
    const P = loadPage();
    P.config(["A · RON", "B · RON"], ["Food"]);
    await P.drop(file("a.csv", ion(lidl)), file("b.csv", ion(lidl, omv)), file("c.csv", ion(lidl, omv)));
    for (const f of ["a.csv", "b.csv", "c.csv"]) P.pickWallet(f, "A · RON");
    expect(ticked(P)).toEqual(["a.csv: LIDL", "b.csv: OMV"]);
    P.pickWallet("a.csv", "B · RON");
    expect(ticked(P), "a.csv is another account now").toEqual(["a.csv: LIDL", "b.csv: LIDL", "b.csv: OMV"]);
    P.pickWallet("a.csv", "A · RON");
    expect(ticked(P), "and one of the three again").toHaveLength(2);
    expect(await imported(P)).toEqual({ A: -5000 });
  });

  it("R2-STMT-2: a statement that follows another one's wallet is of that one's account", async () => {
    const P = loadPage();
    P.config(["A · RON", "B · RON"], ["Food"]);
    await P.drop(file("a.csv", ion(lidl)), file("b.csv", ion(lidl)), file("c.csv", ion(lidl, omv)));
    P.pickWallet("a.csv", "A · RON"); P.pickWallet("b.csv", "B · RON");
    expect([P.byName("c.csv").wallet, P.byName("c.csv").walletSource]).toEqual([P.key("B · RON"), "same-account"]);
    expect(ticked(P)).toEqual(["a.csv: LIDL", "b.csv: LIDL", "c.csv: OMV"]);
    expect(await imported(P)).toEqual({ A: -2000, B: -5000 });
  });

  it("R2-STMT-2: halves of a transfer that turn out to be the same payment are one transfer", async () => {
    const sent = out("2026-10-03", "500,00", "Ion Popescu", "500,00");
    const P = loadPage();
    P.config(["A · RON", "B · RON", "C · RON"], ["Food"], ["Salary"]);
    await P.drop(file("a.csv", ion(sent)), file("b.csv", ion(sent)),
      file("c.csv", ingBusiness(["03.10.2026", "500,00", "Incoming payment", "Ion Popescu", "x", "500,00"], ["04.10.2026", "500,00", "Incoming payment", "Ion Popescu", "y", "1000,00"])));
    P.pickWallet("a.csv", "A · RON"); P.pickWallet("b.csv", "B · RON"); P.pickWallet("c.csv", "C · RON");
    const transfers = () => P.allRows().filter((r: Any) => r.pair?.role === "out").map((r: Any) => P.fileOf(r).name).sort();
    expect(transfers()).toEqual(["a.csv", "b.csv"]);
    P.pickWallet("b.csv", "A · RON");
    expect(transfers()).toHaveLength(1);
    expect(await imported(P), "sent once; the other 500.00 came from elsewhere").toEqual({ A: -50000, C: 100000 });
  });

  it("R2-STMT-2: a row the user ticked or unticked stays as it is, whatever wallet its statement gets", async () => {
    const P = loadPage();
    P.config(["A · RON", "B · RON"], ["Food"]);
    await P.drop(file("a.csv", ion(lidl, omv)), file("b.csv", ion(lidl, omv)));
    P.pickWallet("a.csv", "A · RON"); P.pickWallet("b.csv", "A · RON");
    P.change(P.row("LIDL", "b.csv"), "include", true);     // a payment of its own
    P.change(P.row("OMV", "a.csv"), "include", false);     // not wanted
    expect(ticked(P)).toEqual(["a.csv: LIDL", "b.csv: LIDL"]);
    P.pickWallet("b.csv", "B · RON");
    expect(ticked(P), "b.csv is another account: its OMV is its own").toEqual(["a.csv: LIDL", "b.csv: LIDL", "b.csv: OMV"]);
    P.pickWallet("b.csv", "A · RON");
    expect(ticked(P)).toEqual(["a.csv: LIDL", "b.csv: LIDL", "b.csv: OMV"]);
    P.change(P.row("OMV", "a.csv"), "include", true);
    expect(ticked(P), "ticked again it is the one that is offered").toEqual(["a.csv: LIDL", "a.csv: OMV", "b.csv: LIDL"]);
    // read again, a.csv finds its LIDL offered by the row the user ticked in b.csv; unticked there, it is out for good
    P.cardButton("a.csv", "retry"); await P.settle();
    P.change(P.row("LIDL", "b.csv"), "include", false);
    P.pickWallet("b.csv", "A · RON");
    expect(ticked(P), "without the payment unticked last").toEqual(["b.csv: OMV"]);
  });

  it("R2-STMT-4: the card says when its rows may be those of another statement of the wallet", async () => {
    const rows = [read("2026-10-03", "LIDL", "20.00"), read("2026-10-05", "OMV", "30.00")];
    const cases: [string, Any, Any, Any][] = [
      ["ING CSV and the PDF of the same month", file("a.csv", ion(lidl, omv)), file("b.txt", "statement"), account("RO49INGB0000999900000001", { bank: "ING Bank" })],
      ["one photo twice, without the account on it", file("a.txt", "one"), file("b.txt", "two two"), account(null, { name: null, bank: null })],
    ];
    for (const [name, a, b, who] of cases) {
      const P = loadPage({ claude: claude({ "a.txt": { account: who, transactions: rows }, "b.txt": { account: who, transactions: rows } }) });
      await P.settle();
      P.config(["A · RON", "B · RON"], ["Food"]);
      await P.drop(a); await P.drop(b);
      const both = `2 rows have the same date and amount as rows in ${a.name}, which goes to this wallet too. If both are statements of one account, these payments would be imported twice: untick them in one.`;
      const said = () => /\d+ rows? (?:has|have) the same date and amount as .*? untick them in one\./.exec(P.text("files"))?.[0];
      P.pickWallet(a.name, "A · RON"); P.pickWallet(b.name, "A · RON");
      expect.soft(said(), name).toBe(both);
      expect.soft(ticked(P), "only the user can tell").toHaveLength(4);
      // it goes with its reason
      P.pickWallet(b.name, "B · RON");
      expect.soft(said()).toBeUndefined();
      P.pickWallet(b.name, "A · RON");
      expect.soft(said()).toBe(both);
      P.change(P.row("LIDL", b.name), "include", false);
      expect.soft(said() ?? "").toContain(`1 row has the same date and amount as a row in ${a.name}, `);
      P.change(P.row("OMV", b.name), "include", false);
      expect.soft(said()).toBeUndefined();
      expect.soft(await imported(P)).toEqual({ A: -5000 });
      P.change(P.row("OMV", b.name), "include", true);
      expect.soft(said()).toBeDefined();
      P.cardButton(a.name, "remove");
      expect.soft(said()).toBeUndefined();
    }
  });

  /** A line of a Wise statement: [transaction id, day of November, signed amount, payee, fee, balance after both]. */
  type WiseLine = [string, number, number, string, number, number];
  const day = (n: number) => String(n).padStart(2, "0");
  /** The CSV has a payment and its fee in one amount. */
  const wiseCsv = (from: number, ...lines: WiseLine[]) => file(`statement_111111_EUR_2026-11-${day(from)}_2026-11-30.csv`, [
    "TransferWise ID,Date,Date Time,Amount,Currency,Description,Payment Reference,Running Balance,Merchant,Payee Name,Payer Name,Transaction Details Type",
    ...lines.map(([id, d, amount, who, fee, balance]) => `${id},${day(d)}-11-2026,x,${(amount - fee).toFixed(2)},EUR,Card transaction of ${Math.abs(amount).toFixed(2)} EUR issued by ${who},,${balance.toFixed(2)},${who},,,CARD`)].join("\n"));
  /** The PDF prints the fee as a line of its own, and the newest first. */
  const wisePdf = (...lines: WiseLine[]) => pdfPage([[[42, "EUR statement"]], [[42, "1 November 2026 [GMT+02:00] - 30 November 2026 [GMT+02:00]"]], [[42, "Account Holder"]], [[42, "Ion Popescu"]],
    [[42, "Description"], [387, "Incoming"], [454, "Outgoing"], [527, "Amount"]],
    ...[...lines].reverse().flatMap(([id, d, amount, who, fee, balance]): Line[] => [
      ...(fee ? [[[42, `Wise Charges for: ${id}`], [454, `-${fee.toFixed(2)}`], [527, balance.toFixed(2)]], [[42, `${d} November 2026`], [150, `Transaction: FEE-${id}`]]] as Line[] : []),
      [[42, `Card transaction of ${Math.abs(amount).toFixed(2)} EUR issued by ${who}`], [amount < 0 ? 454 : 387, amount.toFixed(2)], [527, (balance + fee).toFixed(2)]],
      [[42, `${d} November 2026`], [120, "Card ending in 1234"], [220, "Ion Popescu"], [320, `Transaction: ${id}`]]])]);

  it("R2-STMT-7: a Wise payment with a fee is offered once, whichever two exports of the month are dropped", async () => {
    // a refund carries the id of its payment: a part of CARD-2 came back on the same day, another two days later
    const early: WiseLine[] = [["CARD-1", 5, -10, "Lidl", 0, 90], ["CARD-2", 6, -20, "Shop New York", 0.35, 69.65], ["CARD-2", 6, 5, "Shop New York", 0, 74.65]];
    const later: WiseLine[] = [...early, ["CARD-2", 8, 5, "Shop New York", 0, 79.65]];
    const pdf = (n: number) => file(`statement_111111_EUR_2026-11-0${n}_2026-11-30.pdf`, "pdf:" + n);
    const pairs: Record<string, [Any, Any]> = { "CSV, then PDF": [wiseCsv(1, ...early), pdf(2)], "PDF, then CSV": [pdf(1), wiseCsv(2, ...later)], "PDF twice": [pdf(1), pdf(2)], "CSV twice": [wiseCsv(1, ...early), wiseCsv(2, ...later)] };
    for (const [name, files] of Object.entries(pairs)) {
      const P = loadPage({ pdfs: { 1: [wisePdf(...early)], 2: [wisePdf(...later)] } });
      P.config(["W · EUR"], ["Food"], ["Salary"]);
      for (const f of files) await P.drop(f);
      P.pickWallet(files[0].name, "W · EUR");
      expect.soft(await imported(P), `${name}: 10.00 and 20.35 spent, 5.00 back twice`).toEqual({ W: -2035 });
    }
  });

  it("R2-STMT-7: payments with two transaction ids are two payments, also when nothing else tells them apart", async () => {
    const ticket = (id: string, from: number) => file(`statement_111111_EUR_2026-11-${day(from)}_2026-11-30.csv`,
      `TransferWise ID,Date,Date Time,Amount,Currency,Description,Payment Reference,Running Balance,Merchant,Payee Name,Payer Name,Transaction Details Type\n${id},05-11-2026,x,-2.50,EUR,Card transaction of 2.50 EUR issued by Metro,,,Metro,,,CARD`);
    const P = loadPage();
    P.config(["W · EUR"], ["Food"], ["Salary"]);
    await P.drop(ticket("CARD-1", 4)); await P.drop(ticket("CARD-2", 5));
    P.pickWallet("statement_111111_EUR_2026-11-04_2026-11-30.csv", "W · EUR");
    expect(await imported(P)).toEqual({ W: -500 });
  });

  it("R2-STMT-12: what is left out is the copy, not a payment only one of the statements has", async () => {
    // paid, refunded and paid again on one day; exported at noon and in the evening
    const first = card("2026-10-10", "10,00", "LIDL", "90,00");
    const P = loadPage();
    P.config(["A · RON"], ["Food"], ["Salary"]);
    await P.drop(file("noon.csv", ing("Ion", first))); await P.drop(file("evening.csv", ing("Ion", first, inn("2026-10-10", "10,00", "LIDL", "100,00"), card("2026-10-10", "10,00", "LIDL", "90,00"))));
    P.pickWallet("noon.csv", "A · RON");
    expect.soft(await imported(P), "paid twice, refunded once").toEqual({ A: -1000 });
    // a statement that prints the newest payment first
    const Q = loadPage({ claude: claude({
      "noon.txt": { account: account("RO111111"), transactions: [read("2026-10-10", "Lidl", "10.00")] },
      "evening.txt": { account: account("RO111111"), transactions: [read("2026-10-10", "Aldi", "10.00"), read("2026-10-10", "Lidl", "10.00")] } }) });
    await Q.settle();
    Q.config(["A · RON"], ["Food"]);
    await Q.drop(file("noon.txt", "one")); await Q.drop(file("evening.txt", "two two"));
    expect(ticked(Q)).toEqual(["evening.txt: Aldi", "noon.txt: Lidl"]);
  });
});

describe("the review", () => {
  it("R2-STMT-3: Claude's answer does not undo a transfer that \"Apply my choice\" set while it was asked", async () => {
    let release = () => {};
    const answer = claude({ "ron.txt": { account: account("RO111111"), transactions: [read("2026-10-03", "Ion Popescu", "500.00")] },
      "eur.txt": { account: account("DE222222", { currency: "EUR" }), transactions: [read("2026-10-05", "Ion Popescu", "100.00", "out", "EUR")] } }, "Food");
    const P = loadPage({ claude: async (p) => { if (p.startsWith("You assign")) await new Promise<void>((r) => { release = r; }); return answer(p); } });
    await until(() => P.S.sampleState !== "pending");
    P.config(["A · RON", "Cash · RON", "E · EUR"], ["Food"]);
    P.addFiles([file("ron.txt", "one"), file("eur.txt", "two two")]);
    await until(() => P.S.suggest.running); await wait(5);
    P.pickWallet("ron.txt", "A · RON"); P.pickWallet("eur.txt", "E · EUR");
    const mine = P.row("Ion Popescu", "ron.txt"), other = P.row("Ion Popescu", "eur.txt");
    P.change(mine, "kind", "transfer"); P.change(mine, "other", P.key("Cash · RON"));
    expect(P.toast()).toContain("Set 1 other row from Ion Popescu to a transfer with Cash");
    release(); await until(() => !P.S.suggest.running); await P.settle();
    expect(plain([other.kind, other.other, P.blockers()])).toEqual(["transfer", P.key("Cash · RON"), ["1 row needs a choice (or untick them)."]]);
  });

  it("R2-STMT-11: a received amount the user typed on a pair is still there when the pair is made again", async () => {
    const euros = revolutPage("EUR", ["€0.00", "€0.00", "€100.00", "€100.00"], [revIn("Oct 21, 2026", "Exchanged to EUR", "€100.00", "€100.00"), [[440, "500.00 RON"]]]);
    const P = loadPage({ pdfs: { eur: [euros], rev: [
      revolutPage("RON", ["1000.00 RON", "500.00 RON", "0.00 RON", "500.00 RON"], [revOut("Oct 21, 2026", "Exchanged to EUR", "500.00 RON", "500.00 RON"), [[360, "€100.00"]]]), euros] } });
    P.config(["R · RON", "E · EUR"], ["Food"], ["Salary"]);
    await P.drop(file("rev.pdf", "pdf:rev"));
    P.pickWallet("rev.pdf · RON", "R · RON"); P.pickWallet("rev.pdf · EUR", "E · EUR");
    P.change(P.allRows().find((r: Any) => r.direction === "out"), "otherAmount", "99.50");
    expect(P.records().map((r: string[]) => r[9])).toEqual(["99.50"]);
    P.from("2026-10-25"); P.from("");
    expect(P.records().map((r: string[]) => r[9]), "after \"Only from\" was set and cleared").toEqual(["99.50"]);
    P.cardButton("rev.pdf · EUR", "remove");
    await P.drop(file("eur.pdf", "pdf:eur")); P.pickWallet("eur.pdf", "E · EUR");
    expect(P.records().map((r: string[]) => r[9]), "paired with a row of another statement").toEqual(["100.00"]);
  });
});

describe("Apply my choice", () => {
  it("R2-STMT-15: an amount typed in one currency is not taken over by a wallet in another", async () => {
    const store = mockDb(), W = (name: string, currency: string) => ({ name, currency });
    store.store.set("data/users/u1/config", { version: 1, wallets: [W("A", "RON"), W("W", "EUR"), W("U", "USD"), W("Cash", "RON")], categories: [{ name: "Food", kind: "expense" }] });
    store.store.set("data/users/u1/memory/rules/m-dan-pop_out", { key: "dan pop", merchant: "Dan Pop", kind: "transfer", category: null, toWallet: W("U", "USD"), direction: "out", confirmations: 3, lastUsedAt: "2026-11-01" });
    const P = loadPage({ db: store }), eur = "statement_123456_EUR_2026-10-01_2026-10-31.csv";
    await P.settle();
    await P.drop(file("a.csv", ing("Maria Pop", out("2026-10-03", "500,00", "Dan Pop"))), file(eur, wise(["05-10-2026", "-100.00", "EUR", "Sent money to Dan Pop", "Dan Pop", "900.00"])));
    P.pickWallet("a.csv", "A · RON"); P.pickWallet(eur, "W · EUR");
    P.change(P.row("Dan Pop", eur), "otherAmount", "110");          // dollars: the remembered wallet is U · USD
    P.change(P.row("Dan Pop", "a.csv"), "other", P.key("Cash · RON"));
    expect(P.records().map((r: string[]) => [r[4], r[3], "to", r[7], r[9], r[8]].join(" "))).toEqual(["500.00 RON to Cash 500.00 RON", "100.00 EUR to U 110.00 USD"]);
  });
});

describe("Only from", () => {
  it("R2-STMT-14: a row dated before it stays out when its transfer is split afterwards", async () => {
    const P = loadPage();
    P.config(["A · RON", "B · RON", "C · RON"], ["Food"], ["Salary"]);
    await P.drop(file("a.csv", ing("Ion Popescu", out("2026-10-24", "500,00", "Maria Pop"))), file("b.csv", ing("Maria Pop", inn("2026-10-23", "500,00", "Ion Popescu"))));
    P.pickWallet("a.csv", "A · RON"); P.pickWallet("b.csv", "B · RON");
    expect(P.row("Ion Popescu").pair?.role).toBe("in");
    P.from("2026-10-24");
    P.change(P.row("Maria Pop"), "other", P.key("C · RON"));
    expect(P.allRows().map((r: Any) => [r.date, r.include])).toEqual([["2026-10-24", true], ["2026-10-23", false]]);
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

describe("the memory", () => {
  const U = "data/users/u1";
  const stored = (store: Any) => [...store.store.keys()].filter((k: string) => k.includes("/memory/rules/")).map((k: string) => k.split("/").pop()).sort();
  const memory = (o: Any, ...merchants: string[]) => {
    const store = mockDb(o);
    store.store.set(`${U}/config`, { version: 1, wallets: [{ name: "A", currency: "RON" }], categories: [{ name: "Food", kind: "expense" }, { name: "Fun", kind: "expense" }] });
    merchants.forEach((m) => store.store.set(`${U}/memory/rules/m-${m}_out`, { key: m, merchant: m, kind: "expense", category: "Food", toWallet: null, direction: null, confirmations: 3, lastUsedAt: "2026-11-01" }));
    return store;
  };

  it("R2-STMT-8: the download does not replace a rule the user set by hand with Claude's suggestion", async () => {
    const store = memory({});
    const P = loadPage({ db: store, claude: claude({}, "Food") });
    await P.settle();
    await P.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "50,00", "MEGA"), card("2026-10-04", "60,00", "MEGA"))));
    P.pickWallet("a.csv", "A · RON");
    P.applySame(false);
    P.change(P.allRows()[0], "category", "Fun"); await P.settle(); await wait(20);
    const rule = () => store.store.get(`${U}/memory/rules/m-mega_out`).category;
    expect(rule()).toBe("Fun");
    await P.saveCsv(); await P.settle(); await wait(20);
    expect(rule(), "after the download").toBe("Fun");
  });

  it("R2-STMT-9: a rule another tab has just deleted does not end the memory for the visit", async () => {
    const store = memory({ latency: 8 }, "mega", "lidl", "bolt");
    const P = loadPage({ db: store }), T = loadPage({ db: store });
    await P.settle(); await T.settle();
    await P.drop(file("a.csv", ing("Ion Popescu", ...["MEGA", "LIDL", "BOLT", "NOU"].map((m, i) => card("2026-10-03", `5${i},00`, m)))));
    P.pickWallet("a.csv", "A · RON"); await P.settle(); await wait(60);
    P.change(P.row("NOU"), "category", "Food"); await wait(60);
    T.fire("open-memory", "click", {});
    const saved = P.saveCsv();
    T.fire("memory", "click", click({ act: "del-rule", id: "m-bolt_out" }));
    await saved; await wait(200);
    expect(plain([...P.S.rules.keys()].sort()), "the rule is gone in this tab too").toEqual(stored(store));
    P.change(P.row("NOU"), "category", "Fun"); await wait(100);
    expect(plain([P.S.memory, P.S.memoryNote, store.store.get(`${U}/memory/rules/m-nou_out`)?.category])).toEqual(["saved", "", "Fun"]);
  });

  it("R2-STMT-10: a rule the store refused to delete is still listed, and the page says so", async () => {
    let deletions = 0, busy = true;
    const store = memory({ fail: (_: string, op: string) => (busy && op === "delete" && ++deletions > 2 ? "resource_exhausted" : undefined) }, "lidl", "mega", "bolt", "omv", "penny");
    const P = loadPage({ db: store });
    const forget = async () => { P.fire("memory", "click", click({}, "mem-forget")); P.fire("memory", "click", click({}, "forget-yes")); await wait(40); await P.settle(); };
    await P.settle();
    P.fire("open-memory", "click", {});
    await forget();
    expect(stored(store)).toHaveLength(3);
    expect.soft(plain([...P.S.rules.keys()].sort()), `rules on the page after "${P.S.ui.memMsg}"`).toEqual(stored(store));
    expect.soft([P.S.ui.memMsg, P.S.ui.memTone]).toEqual([expect.stringContaining("Not everything could be deleted"), "err"]);
    busy = false;
    await forget();
    expect([stored(store), P.S.rules.size, P.S.ui.memTone]).toEqual([[], 0, "ok"]);
  });

  it("R2-STMT-10: an account or a rule the store refused to delete comes back, and no other rule goes instead", async () => {
    let refused = "";
    const store = memory({ fail: (path: string) => (refused && path.endsWith(refused) ? "resource_exhausted" : undefined) }, "lidl");
    // 301 imported rules, "aashop", "bashop", …: two documents
    const imports = Array.from({ length: 301 }, (_, i) => ({ ...store.store.get(`${U}/memory/rules/m-lidl_out`), key: String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26)) + "shop" }));
    [imports.slice(0, 300), imports.slice(300)].forEach((rules, i) => store.store.set(`${U}/memory/packs/p-00${i}`, { version: 1, importedAt: "2026-11-01T00:00:00Z", rules }));
    store.store.set(`${U}/memory/accounts/a-1`, { label: "Bank", wallet: { name: "A", currency: "RON" }, lastUsedAt: "2026-11-01" });
    const P = loadPage({ db: store });
    await P.settle();
    P.fire("open-memory", "click", {});
    for (const [act, id, doc] of [["del-acc", "a-1", "a-1"], ["del-rule", "m-lidl_out", "m-lidl_out"], ["del-rule", "m-aashop_out", "p-000"]]) {
      const held = () => [P.S.accounts.size, P.S.rules.size, [...store.store].flatMap(([k, v]: [string, Any]) => (k.includes("/packs/") ? v.rules : k.includes("/memory/") ? [v] : [])).length];
      const before = held(), all = before[2];
      const del = async () => { P.fire("memory", "click", click({ act, id })); await wait(20); await P.settle(); };
      refused = doc;
      await del();
      expect.soft([...held(), P.S.ui.memTone], `${id}: accounts and rules on the page, documents and rules stored, after a refusal`).toEqual([...before, "err"]);
      refused = "";
      await del();
      expect.soft([held()[2], P.S.ui.memMsg], `${id}, deleted again`).toEqual([all - 1, ""]);
    }
  });
});
