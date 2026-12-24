// Bug sweep 2026-12-24 (STMT): what the Statement Importer hands over, checked against the app itself (`previewImport` /
// `runImport` on PGlite, the app's money rules, its exports). One test per finding, named by its ID. Every statement is
// invented.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { currencyDecimals, parseAmount } from "@/lib/money";
import { createCategory, listCategories } from "@/server/categories";
import { buildBackup, buildContext } from "@/server/export";
import { previewImport, runImport } from "@/server/import";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { createWallet, listWallets } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";
import { card, file, ing, ingBusiness, inn, loadCore, loadPage, out, plain, revolutPage, revOut, wise, type Any } from "./S24-STMT-page";

let db: DB;
beforeEach(async () => { db = await useFreshDb(); });

describe("amounts", () => {
  it("STMT-1: every currency has the decimals the app gives it, whatever the browser says", () => {
    const { Core } = loadPage({ decimals: { HUF: 2, RSD: 0 } }); // HUF as in Firefox and Safari, RSD as in Chrome
    const codes = Intl.supportedValuesOf("currency");
    expect(plain(codes.map((c) => [c, Core.currencyDecimals(c)]))).toEqual(codes.map((c) => [c, currencyDecimals(c)]));
  });

  it("STMT-4: \"12.000\" in a currency with two decimals is refused, as the app refuses it, not read as 12", async () => {
    expect(parseAmount("12.000", "EUR")).toBeNull();
    // typed as the amount a transfer arrived with
    const P = loadPage();
    P.config(["A · RON", "E · EUR"], ["Food"]);
    await P.drop(file("a.csv", ing("Ion Popescu", out("2026-10-03", "60.000,00", "Schimb"))));
    P.pickWallet("a.csv", "A · RON");
    const [r] = P.allRows();
    P.change(r, "kind", "transfer");
    P.change(r, "other", P.key("E · EUR"));
    for (const typed of ["12,000", "12.000"]) {
      P.change(r, "otherAmount", typed);
      expect([typed, r.otherMinor, P.blockers().length]).toEqual([typed, null, 1]);
    }
    // copied by Claude from a statement that prints "12.000"; other zeros at the end stay harmless
    const core = loadCore();
    const read = core.readExtraction({ account: { currency: "RON" }, transactions: ["12.000", "12.50", "0.500", "1234.500"].map((amount) => ({ date: "2026-10-03", description: "x", merchant: "x", amount, direction: "out" })) });
    const { rows, dropped } = core.settleStatement(read.account, read.rows);
    expect(plain([rows.map((x: Any) => x.minor), dropped.length])).toEqual([[1250, 50, 123450], 1]);
  });
});

describe("overlapping statements in one batch", () => {
  let accounts = 0;
  /** Give every open row a category and return how many entries a new account's import would add. */
  const importable = async (P: Any) => {
    const u = await makeUser(db, `user${++accounts}@x.ro`);
    P.allRows().filter((r: Any) => r.include && P.rowProblem(r)).forEach((r: Any) => P.change(r, "category", r.direction === "out" ? "Food" : "Salary"));
    expect(plain(P.blockers())).toEqual([]);
    const preview = await previewImport(u.id, P.buildCsv(true));
    expect(preview.problems).toEqual([]);
    return preview.transactionsToAdd;
  };

  it("STMT-3: the payment that empties an account (balance 0.00) is offered once", async () => {
    // Two exports of one account: October, and October to November. Three payments in all.
    const ro = [card("2026-10-30", "49,99", "MEGA IMAGE", "100,00"), out("2026-10-31", "100,00", "Maria Ionescu", "0,00")];
    const business: [string, string, string, string, string, string][] = [
      ["30.10.2026", "-49,99", "Outgoing payment", "MEGA IMAGE", "x", "100,00"], ["31.10.2026", "-100,00", "Outgoing payment", "Maria Ionescu", "x", "0,00"]];
    const rev = [revOut("Oct 30, 2026", "Lidl", "49.99 RON", "100.00 RON"), revOut("Oct 31, 2026", "Aldi", "100.00 RON", "0.00 RON")];
    const pdfs = {
      oct: [revolutPage("RON", ["149.99 RON", "149.99 RON", "0.00 RON", "0.00 RON"], rev)],
      nov: [revolutPage("RON", ["149.99 RON", "150.99 RON", "1.00 RON", "0.00 RON"], [...rev, revOut("Nov 2, 2026", "Penny", "1.00 RON", "5.00 RON")])],
    };
    const exports: Record<string, [Any, Any]> = {
      "ING Romania": [file("oct.csv", ing("Ion Popescu", ...ro)), file("oct-nov.csv", ing("Ion Popescu", ...ro, inn("2026-11-02", "500,00", "ACME", "500,00")))],
      "ING Business": [file("oct.csv", ingBusiness(...business)), file("oct-nov.csv", ingBusiness(...business, ["02.11.2026", "500,00", "Incoming payment", "ACME", "x", "500,00"]))],
      Revolut: [file("oct.pdf", "pdf:oct"), file("oct-nov.pdf", "pdf:nov")],
    };
    for (const [bank, files] of Object.entries(exports)) {
      const P = loadPage({ pdfs });
      P.config(["A · RON"], ["Food"], ["Salary"]);
      await P.drop(...files);
      P.pickWallet(files[0].name, "A · RON");
      expect.soft(await importable(P), `${bank}: entries the tracker would add`).toBe(3);
    }
  });

  it("STMT-9: a payment that a statement read by Claude shares with another is offered once", async () => {
    const row = (date: string, description: string, amount: string) => ({ date, description, merchant: description, amount, direction: "out", currency: "RON", accountAmount: null, counterparty: null });
    const shared = [row("2026-10-29", "PENNY", "12.00"), row("2026-10-30", "MEGA IMAGE", "45.90"), row("2026-10-30", "MEGA IMAGE", "45.90")]; // two equal payments on one day
    const answers: Record<string, Any[]> = { "oct.csv": shared, "oct-nov.csv": [...shared, row("2026-11-02", "LIDL", "20.00")], "nov.csv": [row("2026-11-02", "LIDL", "20.00")] };
    const P = loadPage({ claude: (prompt) => prompt.startsWith("You assign") ? { suggestions: [] } : {
      account: { name: "Ion Popescu", identifier: "RO49AAAA1B31007593840000", currency: "RON", bank: "Banca X", periodFrom: null, periodTo: null },
      transactions: answers[/^Source file: (.+)$/m.exec(prompt)![1]],
    } });
    await P.settle();
    P.config(["A · RON"], ["Food"], ["Salary"]);
    await P.drop(file("oct.csv", "x;y;z\n"), file("oct-nov.csv", "x;y;z\n\n"), file("nov.csv", "x;y;z\n\n\n"));
    P.pickWallet("oct.csv", "A · RON");
    expect(await importable(P)).toBe(4);
    const copy = P.row("PENNY", "oct-nov.csv");
    expect(copy.offReason).toBe("a row with the same date and amount is in oct.csv");
    // a payment of its own after all: ticked again, it stays ticked when the marks are made again
    P.change(copy, "include", true);
    P.cardButton("nov.csv", "remove");
    expect(await importable(P)).toBe(5);
  });

  it("STMT-9: rows that both print a balance still match by it, others by date and amount", async () => {
    // Three statements of one Wise balance: two CSV exports made on the same day, and one the page cannot read itself.
    const name = (end: string) => `statement_111111_EUR_2026-11-01_2026-11-${end}`;
    const P = loadPage({ claude: (prompt) => prompt.startsWith("You assign") ? { suggestions: [] } : {
      account: {}, transactions: [{ date: "2026-11-02", description: "Lidl", merchant: "Lidl", amount: "10.00", direction: "out" }],
    } });
    await P.settle();
    P.config(["W · EUR"], ["Food"]);
    await P.drop(file(name("02.csv"), wise(["02-11-2026", "-10.00", "EUR", "Card transaction of 10.00 EUR issued by Lidl", "Lidl", "90.00"])));
    await P.drop(file(name("03.csv"), wise(["02-11-2026", "-10.00", "EUR", "Card transaction of 10.00 EUR issued by Aldi", "Aldi", "80.00"])));
    await P.drop(file(name("30.txt"), "x;y;z"));
    expect(P.allRows().map((r: Any) => [r.merchant, r.balance, r.include])).toEqual([["Lidl", "90.00", true], ["Aldi", "80.00", true], ["Lidl", null, false]]);
  });

  it("STMT-25: removing one statement of an account does not count a transfer twice", async () => {
    // Two exports of Maria's account share the payment from Ion. The second is read first, so it offers the row.
    const shared = inn("2026-10-03", "500,00", "Ion Popescu", "1.500,00");
    const slow = file("maria-1.csv", ing("Maria Pop", shared, inn("2026-10-04", "1,00", "x", "1.501,00"))), read = slow.arrayBuffer;
    slow.arrayBuffer = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); return read(); };
    const P = loadPage();
    P.config(["A · RON", "B · RON"], ["Food"], ["Salary"]);
    await P.drop(slow, file("maria-2.csv", ing("Maria Pop", shared)), file("ion.csv", ing("Ion Popescu", out("2026-10-03", "500,00", "Maria Pop"))),
      file("maria-3.csv", ing("Maria Pop", inn("2026-12-03", "3,00", "x", "9,00"))));
    P.pickWallet("maria-1.csv", "A · RON"); P.pickWallet("ion.csv", "B · RON");
    P.cardButton("maria-3.csv", "remove");
    expect(P.allRows().filter((r: Any) => r.include && r.minor === 50000).map((r: Any) => [P.fileOf(r).name, r.kind])).toEqual([["ion.csv", "transfer"]]);
  });
});

describe("the tracker's lists", () => {
  it("STMT-13: a wallet and a category with a joined emoji keep their names", async () => {
    const u = await makeUser(db, "a@x.ro");
    await createWallet(u.id, { name: "👨‍👩‍👧 Family", currency: "RON", initialBalanceMinor: 0 });
    await createCategory(u.id, { name: "👩‍🍳 Cooking", kind: "expense" });
    const categories = (await listCategories(u.id)).length;
    const P = loadPage({ claude: () => ({ suggestions: [{ index: 0, category: "👩‍🍳 cooking", confidence: 0.9, reason: "x" }] }) });
    await P.settle();
    P.useContext(JSON.stringify(await buildContext(u.id)));
    await P.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "49,99", "MEGA"))), file("b.csv", ing("Maria Pop", card("2026-10-04", "49,99", "MEGA"))));
    const [w] = P.S.config.wallets;
    P.pickWallet("a.csv", `${w.name} · ${w.currency}`);
    // "New wallet…" on the other card, with the name of the one that is there
    P.fire("files", "input", { target: { value: " 👨‍👩‍👧  Family ", dataset: { act: "newname", file: String(P.byName("b.csv").id) } } });
    P.cardButton("b.csv", "add-wallet");
    expect(plain(P.blockers())).toEqual([]);
    await runImport(u.id, P.buildCsv(true));
    expect.soft((await listWallets(u.id)).map((x) => x.name)).toEqual(["👨‍👩‍👧 Family"]);
    expect.soft((await listCategories(u.id)).length, "categories").toBe(categories);
  });

  it("STMT-16: the wallets of a group the backup says is archived are not offered", async () => {
    const u = await makeUser(db, "a@x.ro");
    const group = await createWalletGroup(u.id, { name: "Old company" });
    await createWallet(u.id, { name: "Main", currency: "RON", initialBalanceMinor: 0 });
    await createWallet(u.id, { name: "Firm", currency: "RON", initialBalanceMinor: 0, groupId: group.id });
    await archiveWalletGroup(u.id, group.id);
    // the app hides the wallet and refuses new entries in it
    expect((await previewImport(u.id, "date,type,wallet,currency,amount,category,note\n2026-10-03,expense,Firm,RON,5.00,Food,x\n")).problems).toHaveLength(1);
    const P = loadPage();
    P.useContext(JSON.stringify(await buildBackup(u.id)));
    expect(plain(P.S.config.wallets.map((w: Any) => w.name))).toEqual(["Main"]);
  });
});
