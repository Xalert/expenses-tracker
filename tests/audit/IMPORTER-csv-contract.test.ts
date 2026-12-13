// Audit (IMPORTER): the statement importer's CSV writer and readers against the app's importer.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";
import { previewImport } from "@/server/import";
import { makeUser, useFreshDb } from "../helpers";

const TOOL = path.resolve(import.meta.dirname, "../../tools/statement-importer");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

function loadCore(): Any {
  const html = fs.readFileSync(path.join(TOOL, "index.html"), "utf8");
  const m = /<script id="importer-core">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("importer-core script not found");
  const context = vm.createContext({});
  vm.runInContext(m[1], context);
  return (context as Any).ImporterCore;
}
const core = loadCore();
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("checked: CSV writer through the app importer", () => {
  let userId: number;
  beforeEach(async () => {
    const db = await useFreshDb();
    userId = (await makeUser(db, "imp@example.com")).id;
  });

  it("odd but valid values import cleanly", async () => {
    const W = (name: string, currency: string) => ({ name, currency });
    const items = [
      { date: "2026-01-01", kind: "expense", direction: "out", wallet: W("=Cash", "JPY"), minor: 1200, category: "Food", note: "-1 x, \"q\"\nnext", other: null, otherMinor: null },
      { date: "2026-01-02", kind: "income", direction: "in", wallet: W("Kuwait", "KWD"), minor: 1234567, category: "+Plus", note: "@x Plată ș", other: null, otherMinor: null },
      { date: "2026-01-03", kind: "expense", direction: "out", wallet: W("Big", "EUR"), minor: 10000000000000 /* MAX_AMOUNT_MINOR (CORE-4) */, category: "Food", note: "x".repeat(600), other: null, otherMinor: null },
      { date: "2026-01-04", kind: "transfer", direction: "out", wallet: W("Big", "EUR"), minor: 10000, category: null, note: "'quoted", other: W("=Cash", "JPY"), otherMinor: 16000 },
      { date: "2026-01-05", kind: "transfer", direction: "in", wallet: W("Big", "EUR"), minor: 10000, category: null, note: "", other: W("Kuwait", "KWD"), otherMinor: 30500 },
      { date: "2026-01-06", kind: "transfer", direction: "in", wallet: W("Big", "EUR"), minor: 5, category: null, note: "\t tab", other: W("Big2", "EUR"), otherMinor: null },
    ];
    const csv = core.toCsv(core.exportRecords(items), true);
    const preview = await previewImport(userId, csv);
    expect(preview.problems).toEqual([]);
    expect(preview.transactionsToAdd).toBe(3);
    expect(preview.transfersToAdd).toBe(3);
  });
});

describe("IMPORTER readers and chunking", () => {
  const WISE_HEAD =
    "TransferWise ID,Date,Date Time,Amount,Currency,Description,Payment Reference,Running Balance,Exchange From,Exchange To,Exchange Rate,Payer Name,Payee Name,Payee Account Number,Merchant,Card Last Four Digits,Card Holder Full Name,Attachment,Note,Total fees,Exchange To Amount,Transaction Type,Transaction Details Type";

  it("IMPORTER-5: a Wise conversion into a zero-decimal currency (JPY) is tagged as a conversion like any other", () => {
    const eur = WISE_HEAD + "\n" +
      'BALANCE-1,02-11-2026,02-11-2026 10:00:00.000,-100.00,EUR,"Converted 100.00 EUR to 16,000 JPY",,400.00,EUR,JPY,160,,,,,,,,,0.50,16000,DEBIT,CONVERSION';
    const jpy = WISE_HEAD + "\n" +
      'BALANCE-1,02-11-2026,02-11-2026 10:00:00.000,16000,JPY,"Converted 100.00 EUR to 16,000 JPY",,16000,EUR,JPY,160,,,,,,,,,0,16000,CREDIT,CONVERSION';
    const out = plain(core.parseKnownText(eur, "statement_111111_EUR_2026-11-01_2026-11-30.csv")).statements[0].rows[0];
    const inn = plain(core.parseKnownText(jpy, "statement_222222_JPY_2026-11-01_2026-11-30.csv")).statements[0].rows[0];
    // as for "Converted 100.00 EUR to 497.00 RON": merchant "Wise conversion", fx = the other side, amount in the row's own currency
    expect({ merchant: out.merchant, currency: out.currency, amount: out.amount, fx: out.fx }).toEqual({ merchant: "Wise conversion", currency: null, amount: "100.00", fx: { currency: "JPY", amount: "16000" } });
    expect({ merchant: inn.merchant, fx: inn.fx }).toEqual({ merchant: "Wise conversion", fx: { currency: "EUR", amount: "100.00" } });
  });

  it("IMPORTER-6: chunkText keeps every piece within maxChars", () => {
    const lines = ["a".repeat(10), "01.02.2026 " + "d".repeat(29), "e".repeat(45), "f".repeat(40)];
    const chunks: string[] = core.chunkText(lines.join("\n"), 100);
    expect(chunks.join("\n")).toBe(lines.join("\n"));
    expect(chunks.map((c) => c.length).filter((n) => n > 100)).toEqual([]);
  });

  it("IMPORTER-6b: a single line longer than maxChars is cut into pieces of exactly maxChars, in order", () => {
    const long = "x".repeat(25) + "y".repeat(25) + "z".repeat(5);
    const chunks: string[] = core.chunkText(["head", long, "tail"].join("\n"), 25);
    expect(chunks).toEqual(["head", "x".repeat(25), "y".repeat(25), "zzzzz\ntail"]);
  });
});
