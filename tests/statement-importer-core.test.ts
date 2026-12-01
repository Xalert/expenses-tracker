// More of the statement importer's pure core (tools/statement-importer/index.html, the <script id="importer-core">
// block evaluated as-is): the rules memory (one rule per merchant and direction, imported rules stored in packs), the
// examples and wording of the categorisation prompt, pairing across currencies, and the statement formats the page
// reads without Claude. Every statement here is invented.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

type Wallet = { name: string; currency: string };
type Rule = {
  key: string;
  merchant: string;
  kind: "expense" | "income" | "transfer";
  category: string | null;
  toWallet: Wallet | null;
  direction: "in" | "out" | null;
  confirmations: number;
  lastUsedAt: string | null;
};
type Cand = {
  id: number;
  order: number;
  wallet: string;
  currency: string;
  minor: number;
  direction: "in" | "out";
  date: string;
  forcedOther: string | null;
  fx?: { currency: string; minor: number } | null;
};
type BankRow = {
  date: string;
  booked: string | null;
  description: string;
  merchant: string;
  amount: string;
  direction: "in" | "out";
  currency: string | null;
  accountAmount: string | null;
  counterparty: string | null;
  balance: string | null;
  fx: { currency: string; amount: string } | null;
  card: boolean;
};
type Known = {
  format: string;
  label: string;
  statements: { account: Record<string, string | null>; rows: BankRow[]; skipped: { summary: string; reason: string }[] }[];
};
type Core = {
  keyToDocId(key: string): string;
  ruleDirection(rule: Pick<Rule, "kind" | "direction">): "in" | "out";
  ruleDocId(key: string, direction: "in" | "out"): string;
  readRule(obj: unknown): Rule | null;
  plainRule(rule: Rule & Record<string, unknown>): Rule;
  packDocId(i: number): string;
  buildPacks(rules: Rule[], now: string): { version: number; importedAt: string; rules: Rule[] }[];
  readPack(obj: unknown): Rule[];
  buildMemoryFile(config: { wallets: Wallet[]; categories: unknown[] }, accounts: unknown[], rules: Rule[], now: string): unknown;
  readMemoryFile(text: string): { error?: string; rules: Rule[] };
  pickExamples(rules: Rule[], max: number): { merchant: string; kind: string; category: string }[];
  categorisePrompt(o: { categories: { kind: string; name: string }[]; examples: unknown[]; items: unknown[] }): string;
  pairTransfers(cands: Cand[], blocked: Set<string>): { outId: number; inId: number; otherMinor?: number }[];
  parseKnownText(text: string, fileName: string): Known | null;
  accountSignature(account: Record<string, string | null>): string;
  accountFromFileName(fileName: string): { identifier: string; currency: string; bank: string } | null;
  tagWiseRow(row: { description: string; merchant: string; direction: "in" | "out"; fx?: { currency: string; amount: string } | null }): boolean;
  isWisePdf(lines: PdfLine[]): boolean;
  parseWisePdf(pages: PdfLine[][], fileName: string): Known & { empty: boolean; notes: string[] };
  holderKey(name: string | null): string;
  sameWalletMoves(cands: Move[], holders: Set<string>, blocked: Set<string>): { outId: number; inId: number }[];
};
type PdfLine = { y: number; cells: { x: number; w: number; s: string }[] };
type Move = { id: number; order: number; wallet: string; account: string; minor: number; direction: "in" | "out"; date: string; key: string; ruled: boolean };

function loadCore(): Core {
  const html = fs.readFileSync(path.resolve(import.meta.dirname, "../tools/statement-importer/index.html"), "utf8");
  const m = /<script id="importer-core">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("importer-core script not found in index.html");
  const context = vm.createContext({});
  vm.runInContext(m[1], context);
  return (context as unknown as { ImporterCore: Core }).ImporterCore;
}

const core = loadCore();
/** Values made inside the VM have another realm's prototypes: compare them as plain JSON. */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const rule = (key: string, kind: Rule["kind"], category: string | null, confirmations = 1, extra: Partial<Rule> = {}): Rule => ({
  key,
  merchant: key.toUpperCase(),
  kind,
  category,
  toWallet: null,
  direction: null,
  confirmations,
  lastUsedAt: "2026-10-01",
  ...extra,
});

describe("statement importer rules memory", () => {
  it("keeps one rule per merchant and direction", () => {
    expect(core.ruleDirection({ kind: "expense", direction: null })).toBe("out");
    expect(core.ruleDirection({ kind: "income", direction: null })).toBe("in");
    expect(core.ruleDirection({ kind: "transfer", direction: "in" })).toBe("in");
    expect(core.ruleDirection({ kind: "transfer", direction: "out" })).toBe("out");
    expect(core.ruleDocId("mega image", "out")).toBe("m-mega-image_out");
    expect(core.ruleDocId("mega image", "in")).toBe("m-mega-image_in");
    // "_" never appears in a key's own id, so the suffix cannot collide with a merchant name
    expect(core.keyToDocId("a_b")).toBe("m-a~5f.b");
    expect(core.ruleDocId("", "out")).toBe("");
    // the longest key still fits a document id (200 bytes)
    expect(core.ruleDocId("x".repeat(500), "out").length).toBeLessThanOrEqual(200);
  });

  it("stores imported rules a few hundred to a document and reads them back", () => {
    const rules = Array.from({ length: 700 }, (_, i) => rule(`shop ${String.fromCharCode(97 + (i % 26))}${"x".repeat(Math.floor(i / 26))}`, "expense", "Groceries"));
    const packs = core.buildPacks(rules, "2026-12-01T00:00:00.000Z");
    expect(packs.map((p) => p.rules.length)).toEqual([300, 300, 100]);
    expect([0, 1, 12].map((i) => core.packDocId(i))).toEqual(["p-000", "p-001", "p-012"]);
    // a pack of the longest rules stays far below the 256 KiB a document may hold
    const fat = Array.from({ length: 300 }, () =>
      rule("k".repeat(120), "transfer", null, 999, { merchant: "M".repeat(80), toWallet: { name: "W".repeat(60), currency: "EUR" }, direction: "out" }),
    );
    expect(JSON.stringify(core.buildPacks(fat, "2026-12-01T00:00:00.000Z")[0]).length).toBeLessThan(200 * 1024);
    expect(plain(core.readPack(packs[2]))).toEqual(plain(rules.slice(600)));
    // what the page adds to a rule in memory (where it came from) is not stored
    expect(plain(core.buildPacks([{ ...rules[0], docId: "m-x_out", pack: "p-000" } as Rule], "now")[0].rules[0])).toEqual(plain(rules[0]));
    expect(core.readPack({ rules: [{ key: "x", kind: "expense" }, "junk", rule("ok", "income", "Salary")] })).toHaveLength(1);
    expect(core.readPack(null)).toEqual([]);
  });

  it("a memory file can hold the same merchant for money out and for money in", () => {
    const rules = [rule("amazon", "expense", "Shopping", 5), rule("amazon", "income", "Refund", 4)];
    const text = JSON.stringify(core.buildMemoryFile({ wallets: [], categories: [] }, [], rules, "2026-12-01T00:00:00.000Z"));
    const back = core.readMemoryFile(text);
    expect(back.error).toBeUndefined();
    expect(back.rules.map((r) => core.ruleDocId(r.key, core.ruleDirection(r)))).toEqual(["m-amazon_out", "m-amazon_in"]);
  });
});

describe("statement importer categorisation prompt", () => {
  it("shows Claude the most confirmed merchants of every category in turn", () => {
    const rules = [
      ...Array.from({ length: 40 }, (_, i) => rule(`grocer ${String.fromCharCode(97 + i)}`, "expense", "Groceries", 100 - i)),
      rule("the pub", "expense", "Drinks", 3),
      rule("irish bar", "expense", "Drinks", 9),
      rule("corner cafe", "expense", "Eating Out", 2),
      rule("employer", "income", "Salary", 12),
    ];
    const picked = plain(core.pickExamples(rules, 6));
    // round one: the top merchant of each category (largest category first); round two: the next of each
    expect(picked.map((e) => e.merchant)).toEqual(["GROCER A", "IRISH BAR", "CORNER CAFE", "EMPLOYER", "GROCER B", "THE PUB"]);
    expect(core.pickExamples(rules, 500)).toHaveLength(rules.length);
    expect(core.pickExamples([], 10)).toEqual([]);
  });

  it("asks for the closest category when unsure, and lists up to 150 earlier choices", () => {
    const examples = Array.from({ length: 200 }, (_, i) => ({ merchant: `Shop ${i}`, kind: "expense", category: "Groceries" }));
    const prompt = core.categorisePrompt({
      categories: [{ kind: "expense", name: "Groceries" }, { kind: "expense", name: "Other" }],
      examples,
      items: [{ index: 0, direction: "out", merchant: "GEA", description: "GEA Lausanne", amount: "6.00", currency: "CHF" }],
    });
    expect(prompt).toContain("still pick the closest category");
    expect(prompt).toContain("the list's own transfer category when it looks like a move between the person's own accounts");
    expect(prompt).toContain("Set category to null only when");
    expect(prompt).toContain("Shop 149 → expense: Groceries");
    expect(prompt).not.toContain("Shop 150 →");
    expect(prompt).toContain("0 | out | GEA | GEA Lausanne | 6.00 CHF");
  });
});

describe("statement importer pairs an exchange between two currencies", () => {
  const out = (id: number, extra: Partial<Cand> = {}): Cand => ({ id, order: id, wallet: "eur|EUR", currency: "EUR", minor: 10000, direction: "out", date: "2026-11-02", forcedOther: null, ...extra });
  const inn = (id: number, extra: Partial<Cand> = {}): Cand => ({ id, order: id, wallet: "ron|RON", currency: "RON", minor: 49700, direction: "in", date: "2026-11-02", forcedOther: null, ...extra });

  it("when the money-out row prints the amount received", () => {
    expect(plain(core.pairTransfers([out(1, { fx: { currency: "RON", minor: 49700 } }), inn(2)], new Set()))).toEqual([{ outId: 1, inId: 2, otherMinor: 49700 }]);
  });

  it("when only the money-in row prints the amount sent", () => {
    expect(plain(core.pairTransfers([out(1), inn(2, { fx: { currency: "EUR", minor: 10000 } })], new Set()))).toEqual([{ outId: 1, inId: 2, otherMinor: 49700 }]);
  });

  it("but not more than a day apart, in the same wallet, or when the pair was split by hand", () => {
    const o = out(1, { fx: { currency: "RON", minor: 49700 } });
    expect(core.pairTransfers([o, inn(2, { date: "2026-11-04" })], new Set())).toHaveLength(0);
    expect(core.pairTransfers([o, inn(2, { wallet: "eur|EUR" })], new Set())).toHaveLength(0);
    expect(core.pairTransfers([o, inn(2)], new Set(["1|2"]))).toHaveLength(0);
    expect(core.pairTransfers([o, inn(2, { minor: 49800 })], new Set())).toHaveLength(0);
  });

  it("pairs a long history quickly (each side is looked up by amount)", () => {
    const cands: Cand[] = [];
    for (let i = 0; i < 20000; i++) {
      const minor = 1000 + i;
      cands.push(out(2 * i + 1, { minor, fx: { currency: "RON", minor: minor * 5 } }), inn(2 * i + 2, { minor: minor * 5 }));
    }
    const started = Date.now();
    expect(core.pairTransfers(cands, new Set())).toHaveLength(20000);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("statement importer leaves out a move between two accounts of one wallet", () => {
  const holders = new Set([core.holderKey("DL Ion Popescu")]);
  const row = (id: number, account: string, direction: "in" | "out", key: string, extra: Partial<Move> = {}): Move => ({
    id, order: id, wallet: "personal €|EUR", account, minor: 78000, direction, date: "2026-11-25", key, ruled: false, ...extra,
  });

  it("reads the holder's name without the title", () => {
    expect([...holders]).toEqual(["ion popescu"]);
    expect(core.holderKey("Mr. John Smith")).toBe("john smith");
    expect(core.holderKey(null)).toBe("");
  });

  it("pairs the two sides when one names the account holder, and leaves the rent alone", () => {
    const moves = [
      row(1, "wise", "out", "ion popescu"),                       // Wise → Revolut
      row(2, "revolut", "in", "ion popescu"),                     // … arriving
      row(3, "revolut", "out", "landlord", { ruled: true }),      // the rent, same amount, same day
    ];
    expect(plain(core.sameWalletMoves(moves, holders, new Set()))).toEqual([{ outId: 1, inId: 2 }]);
  });

  it("needs a holder's name, two accounts, one wallet, the same amount and at most 3 days", () => {
    const out = row(1, "wise", "out", "ion popescu");
    expect(core.sameWalletMoves([row(1, "wise", "out", "a friend"), row(2, "revolut", "in", "another friend")], holders, new Set())).toHaveLength(0);
    expect(core.sameWalletMoves([out, row(2, "wise", "in", "ion popescu")], holders, new Set())).toHaveLength(0);
    expect(core.sameWalletMoves([out, row(2, "revolut", "in", "ion popescu", { wallet: "joint|EUR" })], holders, new Set())).toHaveLength(0);
    expect(core.sameWalletMoves([out, row(2, "revolut", "in", "ion popescu", { minor: 78001 })], holders, new Set())).toHaveLength(0);
    expect(core.sameWalletMoves([out, row(2, "revolut", "in", "ion popescu", { date: "2026-11-29" })], holders, new Set())).toHaveLength(0);
    expect(core.sameWalletMoves([out, row(2, "revolut", "in", "ion popescu", { date: "2026-11-28" })], holders, new Set())).toHaveLength(1);
    expect(core.sameWalletMoves([out, row(2, "revolut", "in", "ion popescu")], holders, new Set(["1|2"]))).toHaveLength(0);
    expect(core.sameWalletMoves([out, row(2, "revolut", "in", "ion popescu")], new Set(), new Set())).toHaveLength(0);
  });

  it("a row with a remembered category only pairs when it names the holder itself", () => {
    // a top-up that arrives under another name pairs with the holder-named side …
    expect(core.sameWalletMoves([row(1, "ing", "out", "ion popescu"), row(2, "revolut", "in", "top up by")], holders, new Set())).toHaveLength(1);
    // … unless a rule already says what it is
    expect(core.sameWalletMoves([row(1, "ing", "out", "ion popescu"), row(2, "revolut", "in", "employer", { ruled: true })], holders, new Set())).toHaveLength(0);
    expect(core.sameWalletMoves([row(1, "ing", "out", "ion popescu", { ruled: true }), row(2, "revolut", "in", "top up by")], holders, new Set())).toHaveLength(1);
  });
});

describe("statement importer reads known statement formats without Claude", () => {
  it("ING Romania (Home'Bank CSV): the day the card was used, the merchant, decimal commas", () => {
    const text = [
      "Titular cont: DL Ion Popescu,,,,,,,",
      "Data,,,Detalii tranzactie,Debit,,Credit,Balanta",
      '02 noiembrie 2026,,,Cumparare POS,"49,99",,,"1.746,05"',
      ",,,Data autorizarii: 31-10-2026,,,,",
      ",,,Tranzactie la:MEGA IMAGE 0412  RO  BUCURESTI,,,,",
      '03 noiembrie 2026,,,Incasare,,,"1.000,00","2.746,05"',
      ",,,Ordonator:Maria Ionescu,,,,",
      ",,,Detalii:Chirie,,,,",
    ].join("\n");
    const known = plain(core.parseKnownText(text, "Tranzactii_test.csv"));
    expect(known?.format).toBe("ing-ro");
    const st = known!.statements[0];
    expect(st.account).toMatchObject({ name: "Ion Popescu", currency: "RON", bank: "ING", identifier: null });
    expect(st.skipped).toEqual([]);
    expect(st.rows).toHaveLength(2);
    expect(st.rows[0]).toMatchObject({ date: "2026-10-31", booked: "2026-11-02", merchant: "MEGA IMAGE 0412", amount: "49.99", direction: "out", balance: "1746.05", card: true });
    expect(st.rows[1]).toMatchObject({ date: "2026-11-03", booked: null, merchant: "Maria Ionescu", description: "Incasare · Maria Ionescu · Chirie", amount: "1000.00", direction: "in", card: false });
    // no account number is printed, so the account is recognised by bank + holder
    expect(core.accountSignature(st.account)).toBe("bn:ingionpopescu");
  });

  it("ING Business (accounts history CSV): signed amounts, the payment day of a card row", () => {
    const text = [
      "Initial balance;End balance;account number;book date;amount;currency;transaction type;counterparty's name;counterparty's account;transaction details;balance after transaction",
      "0,00;;;01.10.2026;;;;;;;",
      ";;RO00INGB0000000000000001;02.10.2026;-150,00;RON;POS purchase;;;Card No: 1234 Date: 01-10-2026 OFFICE DEPOT;850,00",
      ";;RO00INGB0000000000000001;05.10.2026;5000,00;RON;Incoming payment;CLIENT SRL;RO11BANK0000000000000002;Invoice 12;5850,00",
    ].join("\n");
    const known = plain(core.parseKnownText(text, "ING.Accounts.history(CSV)_test.csv"));
    expect(known?.format).toBe("ing-business");
    const st = known!.statements[0];
    expect(st.account).toMatchObject({ identifier: "RO00INGB0000000000000001", currency: "RON", bank: "ING" });
    expect(st.rows).toHaveLength(2);
    expect(st.rows[0]).toMatchObject({ date: "2026-10-01", booked: "2026-10-02", merchant: "POS purchase", amount: "150.00", direction: "out", balance: "850.00", card: true });
    expect(st.rows[1]).toMatchObject({ date: "2026-10-05", merchant: "CLIENT SRL", amount: "5000.00", direction: "in", counterparty: "RO11BANK0000000000000002", card: false });
  });

  it("Wise (statement CSV): the balance from the file name, a conversion with the other side's amount", () => {
    const text = [
      "TransferWise ID,Date,Date Time,Amount,Currency,Description,Payment Reference,Running Balance,Exchange From,Exchange To,Exchange Rate,Payer Name,Payee Name,Payee Account Number,Merchant,Card Last Four Digits,Card Holder Full Name,Attachment,Note,Total fees,Exchange To Amount,Transaction Type,Transaction Details Type",
      "BALANCE-1,02-11-2026,02-11-2026 10:00:00.000,-100.00,EUR,Converted 100.00 EUR to 497.00 RON,,400.00,EUR,RON,4.97,,,,,,,,,0.50,497.00,DEBIT,CONVERSION",
      "CARD-2,03-11-2026,03-11-2026 12:00:00.000,-12.50,EUR,Card transaction of 12.50 EUR issued by Cafe Central,,387.50,,,,,,,Cafe Central,1234,Ion Popescu,,,0,,DEBIT,CARD",
      "TRANSFER-3,04-11-2026,04-11-2026 09:00:00.000,0.00,EUR,Nothing,,387.50,,,,,,,,,,,,0,,DEBIT,TRANSFER",
    ].join("\n");
    const known = plain(core.parseKnownText(text, "statement_123456_EUR_2026-11-01_2026-11-30.csv"));
    expect(known?.format).toBe("wise");
    const st = known!.statements[0];
    expect(st.account).toMatchObject({ identifier: "wise123456", currency: "EUR", bank: "Wise" });
    expect(st.rows).toHaveLength(2);
    expect(st.rows[0]).toMatchObject({ date: "2026-11-02", merchant: "Wise conversion", amount: "100.00", direction: "out", fx: { currency: "RON", amount: "497.00" }, card: false });
    expect(st.rows[1]).toMatchObject({ date: "2026-11-03", merchant: "Cafe Central", amount: "12.50", direction: "out", card: true });
    expect(st.rows[1].description).toContain("card: Ion Popescu");
  });

  it("recognises a Wise export by its file name, so the PDF Claude reads is the same account as the CSV", () => {
    const pdf = core.accountFromFileName("statement_123456_EUR_2026-11-01_2026-11-30.pdf");
    expect(plain(pdf)).toEqual({ identifier: "wise123456", currency: "EUR", bank: "Wise" });
    const csv = plain(core.parseKnownText("TransferWise ID,Date,Date Time,Amount,Currency,Description\nA-1,02-11-2026,x,-1.00,EUR,Fee", "statement_123456_EUR_2026-11-01_2026-11-30.csv"));
    expect(core.accountSignature(pdf!)).toBe(core.accountSignature(csv!.statements[0].account));
    // a jar has its own balance id, though its PDF prints the same holder and IBAN
    expect(core.accountSignature(core.accountFromFileName("statement_654321_EUR_2026-11-01_2026-11-30.pdf")!)).not.toBe(core.accountSignature(pdf!));
    expect(core.accountFromFileName("Extras de cont noiembrie_2026_RO00INGB0000000000000001_RON.pdf")).toBeNull();
    expect(core.accountFromFileName("statement_123456_XXX_2026-11-01_2026-11-30.pdf")).toBeNull();
    expect(core.accountFromFileName("statement.pdf")).toBeNull();
  });

  it("names Wise's conversions and jar moves alike, whoever read the statement", () => {
    // as Claude gives them from the PDF: the jar's name as merchant
    const move = { description: "Moved 1,000.00 EUR from Rainy Day", merchant: "Rainy Day", direction: "in" as const };
    expect(core.tagWiseRow(move)).toBe(true);
    expect(move.merchant).toBe("Wise jar move");
    const conv = { description: "Converted 100.00 EUR to 497.00 RON", merchant: "Wise", direction: "in" as const, fx: null as { currency: string; amount: string } | null };
    expect(core.tagWiseRow(conv)).toBe(true);
    expect(plain(conv)).toMatchObject({ merchant: "Wise conversion", fx: { currency: "EUR", amount: "100.00" } });
    const card = { description: "Card transaction of 12.50 EUR issued by Cafe Central", merchant: "Cafe Central", direction: "out" as const };
    expect(core.tagWiseRow(card)).toBe(false);
    expect(card.merchant).toBe("Cafe Central");
  });

  describe("Wise (statement PDF)", () => {
    // One line of the PDF as pdfLines gives it: cells left to right. Amount columns start at x = 387 / 454 / 527.
    let y = 800;
    const line = (...cells: [number, string][]): PdfLine => ({ y: (y -= 12), cells: cells.map(([x, s]) => ({ x, w: 10, s })) });
    const head = (title: string, total: string) => [
      line([42, "Wise Europe SA"]),
      line([42, title]),
      line([42, "1 November 2026 [GMT+01:00] - 30 November 2026 [GMT+01:00]"]),
      line([44, "Account Holder"], [303, "IBAN"], [432, "Swift/BIC"]),
      line([44, "Ion Popescu"], [303, "BE00 1111 2222 3333"], [432, "TRWIBEB1XXX"]),
      line([44, "Strada Exemplu 1"]),
      line([44, `${title.replace(" statement", "")} on 30 November 2026 [GMT+01:00]`], [496, total]),
      line([42, "Description"], [387, "Incoming"], [454, "Outgoing"], [527, "Amount"]),
    ];
    const foot = (n: string) => line([36, "ref:00000000-0000-0000-0000-000000000000"], [546, n]);
    const page1 = [
      ...head("EUR statement", "1,089.40 EUR"),
      // newest first, as Wise prints them
      line([42, "Moved 300.00 EUR to Holiday"], [458, "-300.00"], [530, "1,089.40"]),
      line([42, "28 November 2026"], [140, "Transaction: BALANCE-5"]),
      line([42, "Received money from Maria Ionescu with reference"], [393, "390.00"], [530, "1,389.40"]),
      line([42, "chirie noiembrie"]),
      line([42, "25 November 2026"], [140, "Transaction: TRANSFER-4"]),
      line([42, "Wise Charges for: CARD-3"], [468, "-0.60"], [530, "999.40"]),
      line([42, "14 November 2026"], [140, "Card ending in 1234"], [250, "Ion Popescu"], [330, "Transaction: FEE-CARD-3"]),
      foot("1 / 2"),
    ];
    const page2 = [
      line([42, "Card transaction of 100.00 CHF issued by Hotel Exemplu Lutry (fee:"], [459, "-108.00"], [530, "1,000.00"]),
      line([42, "0.60 EUR)"]),
      line([42, "14 November 2026"], [140, "Card ending in 1234"], [250, "Ion Popescu"], [330, "Transaction: CARD-3"]),
      line([42, "Sent money to Ion Popescu"], [458, "-500.00"], [530, "1,108.00"]),
      line([42, "5 November 2026 ·"], [140, "Transaction: TRANSFER-2"]),
      line([42, "Paid to TELECOM"], [462, "-42.00"], [530, "1,608.00"]),
      line([42, "3 November 2026"], [140, "Transaction: DIRECT_DEBIT-1"], [330, "Reference: 0042"]),
      line([44, "Wise is the trading name of Wise Europe SA, a Payment Institution"]),
      line([45, "Need help? Visit wise.com/help"]),
      foot("2 / 2"),
    ];

    it("reads every line: dates, signed amounts, merchants, a wrapped description, the fee as its own row", () => {
      expect(core.isWisePdf(page1)).toBe(true);
      const known = plain(core.parseWisePdf([page1, page2], "statement_123456_EUR_2026-11-01_2026-11-30.pdf"));
      const st = known.statements[0];
      expect(known).toMatchObject({ format: "wise-pdf", empty: false, notes: [] });
      expect(st.account).toEqual({ name: "EUR balance", holder: "Ion Popescu", identifier: "wise123456", currency: "EUR", bank: "Wise", periodFrom: "2026-11-01", periodTo: "2026-11-30" });
      expect(st.skipped).toEqual([]);
      // oldest first
      expect(st.rows.map((r) => [r.date, r.direction, r.amount, r.merchant, r.balance])).toEqual([
        ["2026-11-03", "out", "42.00", "TELECOM", "1608.00"],
        ["2026-11-05", "out", "500.00", "Ion Popescu", "1108.00"],
        ["2026-11-14", "out", "100.00", "Hotel Exemplu Lutry", "1000.00"],
        ["2026-11-14", "out", "0.60", "Wise", "999.40"],
        ["2026-11-25", "in", "390.00", "Maria Ionescu", "1389.40"],
        ["2026-11-28", "out", "300.00", "Wise jar move", "1089.40"],
      ]);
      // the card payment keeps the amount in francs, with what left the account in euros
      expect(st.rows[2]).toMatchObject({ currency: "CHF", accountAmount: "108.00", card: true });
      expect(st.rows[2].description).toBe("Card transaction of 100.00 CHF issued by Hotel Exemplu Lutry (fee: 0.60 EUR) · card: Ion Popescu");
      expect(st.rows[0].description).toBe("Paid to TELECOM · 0042");
      expect(st.rows[4].description).toBe("Received money from Maria Ionescu with reference chirie noiembrie");
      expect(st.rows[3].card).toBe(false);
    });

    it("says when the running balance does not add up (a line misread or missing)", () => {
      const broken = page2.filter((l) => !/^Sent money|^5 November/.test(l.cells[0].s));
      expect(core.parseWisePdf([page1, broken], "statement_123456_EUR_2026-11-01_2026-11-30.pdf").notes).toHaveLength(1);
    });

    it("a jar's statement is its own account, and a month without transactions is an empty statement", () => {
      const jar = [...head("'Holiday' EUR statement", "300.00 EUR"), line([44, "Wise is the trading name of Wise Europe SA"]), foot("1 / 1")];
      const known = plain(core.parseWisePdf([jar], "statement_654321_EUR_2026-11-01_2026-11-30.pdf"));
      expect(known.empty).toBe(true);
      expect(known.statements[0].account).toMatchObject({ name: "Holiday", holder: "Ion Popescu", identifier: "wise654321" });
      expect(known.statements[0].rows).toEqual([]);
      // without Wise's file name the jar is still told from the balance
      const renamed = core.parseWisePdf([jar], "holiday.pdf").statements[0].account;
      const balance = core.parseWisePdf([page1, page2], "main.pdf").statements[0].account;
      expect(core.accountSignature(renamed)).not.toBe(core.accountSignature(balance));
      expect(core.isWisePdf([line([42, "EUR Statement"]), line([42, "Balance summary"])])).toBe(false);
    });
  });

  it("leaves any other text to Claude", () => {
    expect(core.parseKnownText("Date;Description;Amount\n01.10.2026;LIDL;-45,90", "bank.csv")).toBeNull();
  });
});
