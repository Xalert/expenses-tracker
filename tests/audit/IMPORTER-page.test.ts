// Audit (IMPORTER): the statement importer's page script (the second <script> of tools/statement-importer/index.html),
// evaluated in a Node VM with rendering stubbed out and its internal functions exposed, so its row / pairing / wallet
// logic can be driven without a browser. The page file itself is not changed: the hook is added to the evaluated copy.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";
import { previewImport } from "@/server/import";
import { archiveWallet, createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const HTML = fs.readFileSync(path.resolve(import.meta.dirname, "../../tools/statement-importer/index.html"), "utf8");

function loadPage(): Any {
  const core = /<script id="importer-core">([\s\S]*?)<\/script>/.exec(HTML)![1];
  const pageStart = HTML.indexOf("<script>\n(function () {");
  const page = HTML.slice(pageStart + "<script>".length, HTML.lastIndexOf("</script>"));
  const hook = `
  renderAll = function () {}; renderFiles = function () {}; renderReview = function () {}; renderMemory = function () {};
  renderCaps = function () {}; renderNotices = function () {}; renderSetup = function () {}; renderExport = function () {};
  renderSuggest = function () {}; toast = function () {};
  globalThis.__P = { S: S, createRows: createRows, runPairing: runPairing, setFileWallet: setFileWallet, exportItems: exportItems,
    buildCsv: buildCsv, blockers: blockers, rowChanged: rowChanged, assignRememberedWallet: assignRememberedWallet, wkey: wkey,
    markOverlaps: markOverlaps, needsAttention: needsAttention, displayStatus: displayStatus, bindEvents: bindEvents };
`;
  const hooked = page.replace(/\n\s*boot\(\);\s*\n\}\)\(\);\s*$/, "\n" + hook + "\n})();");
  if (hooked === page) throw new Error("could not hook the page script");
  // A document whose elements only record their event listeners, so the page's own handlers can be called.
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const element = (id: string) => ({
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const k = id + ":" + type;
      listeners.set(k, [...(listeners.get(k) ?? []), fn]);
    },
    focus() {}, scrollIntoView() {}, classList: { add() {}, remove() {}, toggle() {} },
  });
  const document = { getElementById: element };
  const context = vm.createContext({ window: {}, document, navigator: {}, setTimeout, clearTimeout, TextEncoder, TextDecoder });
  vm.runInContext(core, context);
  vm.runInContext(hooked, context);
  const P = (context as Any).__P;
  P.fire = (id: string, type: string, e: unknown) => (listeners.get(id + ":" + type) ?? []).forEach((fn) => fn(e));
  P.bindEvents();
  return P;
}
/** A click on a button with these data attributes / id, as the page's delegated handlers see it. */
const click = (attrs: { id?: string; dataset?: Record<string, string> }) => ({ target: { closest: () => ({ id: attrs.id ?? "", dataset: attrs.dataset ?? {} }) } });

type Row = { date: string; description: string; merchant: string; minor: number; direction: "in" | "out"; foreign?: null; fx?: null; balance?: string | null; card?: boolean };
let nextFile = 1000;
function addFile(P: Any, opts: { name: string; currency: string; sigId: string; account?: Any; rows: Row[] }) {
  const f = {
    id: nextFile++, file: null, name: opts.name, size: 1, lastModified: 1, kind: "text", status: "done", error: null, rowIds: [], dropped: [],
    wallet: null, walletSource: null, newWalletOpen: false, newWalletName: "", thinking: false, received: 0, part: 0, parts: 0, ctl: null,
    account: opts.account ?? { name: null, holder: null }, currency: opts.currency, sigId: opts.sigId, signature: opts.sigId, label: opts.name,
  };
  P.S.files.push(f);
  P.createRows(f, opts.rows.map((r) => ({ foreign: null, fx: null, counterparty: null, booked: null, balance: null, ...r })));
  return f;
}

describe("IMPORTER page logic", () => {
  let userId: number;
  beforeEach(async () => {
    const db = await useFreshDb();
    userId = (await makeUser(db, "page@example.com")).id;
  });

  it("IMPORTER-1: a move left out as 'same wallet' comes back once the two statements are in different wallets", () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "Personal", currency: "EUR" }, { name: "Holiday jar", currency: "EUR" });
    P.S.config.categories.push({ name: "Food", kind: "expense" });
    const main = addFile(P, { name: "statement_111111_EUR_2026-11-01_2026-11-30.csv", currency: "EUR", sigId: "a-1",
      rows: [{ date: "2026-11-28", description: "Moved 300.00 EUR to Holiday", merchant: "Wise jar move", minor: 30000, direction: "out" }] });
    const jar = addFile(P, { name: "statement_222222_EUR_2026-11-01_2026-11-30.csv", currency: "EUR", sigId: "a-2",
      rows: [{ date: "2026-11-28", description: "Moved 300.00 EUR from Personal", merchant: "Wise jar move", minor: 30000, direction: "in" }] });
    const PERSONAL = P.wkey({ name: "Personal", currency: "EUR" });
    const JAR = P.wkey({ name: "Holiday jar", currency: "EUR" });
    // first both statements are put in one wallet (a pick by mistake, or a remembered one)
    P.setFileWallet(main, PERSONAL, "chosen", true);
    P.setFileWallet(jar, PERSONAL, "chosen", true);
    P.runPairing();
    expect(P.exportItems()).toHaveLength(0); // right: nothing left the wallet
    // the user corrects the jar's wallet: now 300.00 really moved from Personal to Holiday jar
    P.setFileWallet(jar, JAR, "chosen", false);
    const items = JSON.parse(JSON.stringify(P.exportItems()));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "transfer", minor: 30000, wallet: { name: "Personal" }, other: { name: "Holiday jar" } });
  });

  it("IMPORTER-1b: the same with a move recognised by the holder's name", () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "Personal", currency: "EUR" }, { name: "Joint", currency: "EUR" });
    const wise = addFile(P, { name: "wise.pdf", currency: "EUR", sigId: "a-1", account: { name: "EUR balance", holder: "Ion Popescu" },
      rows: [{ date: "2026-11-25", description: "Sent money to Ion Popescu", merchant: "Ion Popescu", minor: 78000, direction: "out" }] });
    const rev = addFile(P, { name: "revolut.pdf", currency: "EUR", sigId: "a-2", account: { name: "EUR account", holder: null },
      rows: [{ date: "2026-11-25", description: "Payment from Ion Popescu", merchant: "Ion Popescu", minor: 78000, direction: "in" }] });
    P.setFileWallet(wise, P.wkey({ name: "Personal", currency: "EUR" }), "chosen", true);
    P.setFileWallet(rev, P.wkey({ name: "Personal", currency: "EUR" }), "chosen", true);
    P.runPairing();
    expect(P.exportItems()).toHaveLength(0);
    P.setFileWallet(rev, P.wkey({ name: "Joint", currency: "EUR" }), "chosen", false);
    const items = JSON.parse(JSON.stringify(P.exportItems()));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "transfer", minor: 78000, other: { name: "Joint" } });
  });

  it("IMPORTER-2: a remembered transfer rule to a wallet the tracker's context file left out as archived is not applied, and the CSV imports", async () => {
    await createWallet(userId, { name: "Main", currency: "EUR", initialBalanceMinor: 0 });
    const old = await createWallet(userId, { name: "Old Visa", currency: "EUR", initialBalanceMinor: 0 });
    await archiveWallet(userId, old.id);
    const P = loadPage();
    // the lists as "Use these" left them from the context file: Old Visa is archived, so it is not there
    P.S.config.wallets.push({ name: "Main", currency: "EUR" });
    P.S.config.categories.push({ name: "Food", kind: "expense" });
    // a rule remembered (twice) before the wallet was archived
    const rule = { key: "visa payoff", merchant: "VISA PAYOFF", kind: "transfer", category: null, toWallet: { name: "Old Visa", currency: "EUR" },
      direction: "out", confirmations: 2, lastUsedAt: "2026-06-01" };
    P.S.rules.set("m-visa-payoff_out", rule);
    const f = addFile(P, { name: "bank.csv", currency: "EUR", sigId: "a-9",
      rows: [{ date: "2026-11-03", description: "VISA PAYOFF 1234", merchant: "Visa Payoff", minor: 5000, direction: "out" }] });
    P.setFileWallet(f, P.wkey({ name: "Main", currency: "EUR" }), "chosen", true);
    P.runPairing();
    // the rule is skipped: "Old Visa" stays out of the lists and the row asks for a choice …
    const wallets = JSON.parse(JSON.stringify(P.S.config.wallets.map((w: Any) => w.name)));
    const blockers = JSON.parse(JSON.stringify(P.blockers()));
    expect({ wallets, blockers }).toEqual({ wallets: ["Main"], blockers: ["1 row needs a choice (or untick them)."] });
    // … and once the user chooses, the app takes the whole file
    P.rowChanged(P.S.rows.get(f.rowIds[0]), "category", "Food");
    expect(P.blockers()).toHaveLength(0);
    const preview = await previewImport(userId, P.buildCsv(true));
    expect(preview.problems).toEqual([]);
  });

  it("IMPORTER-2b: a remembered account wallet that is no longer listed is not used (and not added back)", async () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "Main", currency: "EUR" });
    P.S.accounts.set("a-9", { label: "Bank", wallet: { name: "Old Visa", currency: "EUR" }, lastUsedAt: "2026-06-01" });
    const f = addFile(P, { name: "bank.csv", currency: "EUR", sigId: "a-9",
      rows: [{ date: "2026-11-03", description: "Coffee", merchant: "Coffee", minor: 500, direction: "out" }] });
    P.assignRememberedWallet(f);
    expect({ wallet: f.wallet, wallets: JSON.parse(JSON.stringify(P.S.config.wallets.map((w: Any) => w.name))) }).toEqual({ wallet: null, wallets: ["Main"] });
  });

  it("IMPORTER-2c: 'Use these' with a context file that leaves out an archived wallet does not put it straight back", () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "Main", currency: "EUR" }, { name: "Old Visa", currency: "EUR" });
    const f = addFile(P, { name: "visa.csv", currency: "EUR", sigId: "a-7",
      rows: [{ date: "2026-11-03", description: "Coffee", merchant: "Coffee", minor: 500, direction: "out" }] });
    P.setFileWallet(f, P.wkey({ name: "Old Visa", currency: "EUR" }), "chosen", true); // remembered for this account
    P.S.ui.trackerPreview = { source: "context", wallets: [{ name: "Main", currency: "EUR" }], categories: [] };
    P.fire("setup", "click", click({ id: "tracker-use" }));
    expect(JSON.parse(JSON.stringify(P.S.config.wallets.map((w: Any) => w.name)))).toEqual(["Main"]);
  });

  it("IMPORTER-3: removing the earlier of two overlapping exports lets the later file's copies of its rows back in", () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "ING", currency: "RON" });
    P.S.config.categories.push({ name: "Food", kind: "expense" });
    const shared = { date: "2026-10-20", description: "Cumparare POS · MEGA IMAGE", merchant: "MEGA IMAGE", minor: 4999, direction: "out" as const, balance: "1746.05" };
    const first = addFile(P, { name: "Tranzactii_oct.csv", currency: "RON", sigId: "a-ing", rows: [shared] });
    P.markOverlaps(first);
    const second = addFile(P, { name: "Tranzactii_oct_nov.csv", currency: "RON", sigId: "a-ing",
      rows: [shared, { ...shared, date: "2026-11-02", minor: 1000, balance: "1736.05" }] });
    P.markOverlaps(second);
    for (const f of [first, second]) P.setFileWallet(f, P.wkey({ name: "ING", currency: "RON" }), "chosen", true);
    P.runPairing();
    P.S.rows.forEach((r: Any) => { if (r.include) r.category = "Food"; });
    expect(P.exportItems()).toHaveLength(2); // right: the shared row once
    // the user removes the first file (the wrong export, say) with its card's Remove button
    P.fire("files", "click", click({ dataset: { act: "remove", file: String(first.id) } }));
    expect(P.S.files).toHaveLength(1);
    const rows = JSON.parse(JSON.stringify([...P.S.rows.values()].map((r: Any) => ({ date: r.date, include: r.include, offReason: r.offReason }))));
    expect(rows).toEqual([
      { date: "2026-10-20", include: true, offReason: null },
      { date: "2026-11-02", include: true, offReason: null },
    ]);
  });

  it("IMPORTER-3b: a row the user unticked stays unticked, and 'Try again' on the earlier file lets the copies back in until it is read again", () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "ING", currency: "RON" });
    const shared = { date: "2026-10-20", description: "Cumparare POS · MEGA IMAGE", merchant: "MEGA IMAGE", minor: 4999, direction: "out" as const, balance: "1746.05" };
    const other = { ...shared, date: "2026-10-21", minor: 1500, balance: "1731.05" };
    const first = addFile(P, { name: "a.csv", currency: "RON", sigId: "a-ing", rows: [shared, other] });
    P.markOverlaps(first);
    const second = addFile(P, { name: "b.csv", currency: "RON", sigId: "a-ing", rows: [shared, other] });
    P.markOverlaps(second);
    const [s1, s2] = second.rowIds.map((id: number) => P.S.rows.get(id));
    expect([s1.include, s2.include]).toEqual([false, false]);
    // the user unticks the second copy themselves (ticking it again, then unticking)
    P.rowChanged(s2, "include", true);
    P.rowChanged(s2, "include", false);
    P.fire("files", "click", click({ dataset: { act: "retry", file: String(first.id) } }));
    expect({ s1: s1.include, s1Reason: s1.offReason, s2: s2.include }).toEqual({ s1: true, s1Reason: null, s2: false });
  });

  it("IMPORTER-4: after 'Use these' drops the wallet of one side of a paired transfer, the pair is undone and its row shows as needing attention", () => {
    const P = loadPage();
    P.S.config.wallets.push({ name: "Current", currency: "RON" }, { name: "Savings", currency: "RON" });
    P.S.config.categories.push({ name: "Food", kind: "expense" }, { name: "Salary", kind: "income" });
    const a = addFile(P, { name: "current.csv", currency: "RON", sigId: "a-1",
      rows: [{ date: "2026-10-03", description: "Transfer to savings", merchant: "Transfer", minor: 100000, direction: "out" }] });
    const b = addFile(P, { name: "savings.txt", currency: "RON", sigId: "a-2",
      rows: [{ date: "2026-10-04", description: "Transfer from current", merchant: "Transfer", minor: 100000, direction: "in" }] });
    P.setFileWallet(a, P.wkey({ name: "Current", currency: "RON" }), "chosen", true);
    // (picked without a signature to remember it under; with one, "Use these" re-adds the wallet at once: IMPORTER-2)
    P.setFileWallet(b, P.wkey({ name: "Savings", currency: "RON" }), "chosen", true);
    P.S.accounts.delete("a-2");
    P.runPairing();
    const out = P.S.rows.get(a.rowIds[0]);
    expect(out.pair?.role).toBe("out");
    // a context file without "Savings" (archived in the tracker) is loaded and "Use these" pressed
    P.S.ui.trackerPreview = { source: "context", wallets: [{ name: "Current", currency: "RON" }], categories: [{ name: "Food", kind: "expense" }] };
    P.fire("setup", "click", click({ id: "tracker-use" }));
    expect(b.wallet).toBeNull();
    // the out row is no longer a "paired transfer" (which "Needs attention only" would hide): it is back as the row it was, needing a category
    expect({ pair: out.pair ? out.pair.role : null, status: P.displayStatus(out), attention: P.needsAttention(out), blockers: JSON.parse(JSON.stringify(P.blockers())) })
      .toEqual({ pair: null, status: "needs-choice", attention: true, blockers: ["Choose a wallet for savings.txt.", "1 row needs a choice (or untick them)."] });
  });
});
