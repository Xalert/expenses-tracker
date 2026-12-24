// Bug sweep 2026-12-24 (STMT): the Statement Importer's review state, driven through the page's own handlers. One test per
// finding, named by its ID. Every statement is invented.
import { describe, expect, it } from "vitest";
import { card, context, file, ing, inn, loadPage, mockDb, out, plain, revIn, revolutPage, revOut, type Any } from "./S24-STMT-page";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Wait for `done`, at most a second. */
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await wait(10); };
/** What a row would be exported as, and whether it is part of a pair. */
const state = (r: Any) => plain([r.direction, r.minor, r.kind, r.include, r.pair?.role ?? null]);
const suggest = (byMerchant: Record<string, string>) => (prompt: string) => ({
  suggestions: prompt.split("\n").filter((l) => /^\d+ \| (in|out) \| /.test(l)).flatMap((l) => {
    const [i, dir, merchant] = l.split(" | ");
    return byMerchant[merchant] ? [{ index: Number(i), category: byMerchant[merchant], kind: dir === "in" ? "income" : "expense", confidence: 0.6, reason: "x" }] : [];
  }),
});

describe("transfers", () => {
  it("STMT-5: another wallet or another received amount on a paired transfer still leaves a transfer", async () => {
    const P = loadPage({ claude: suggest({ Maria: "Other", Ion: "Gifts" }) });
    await P.settle();
    P.config(["A · RON", "B · RON", "C · RON"], ["Other"], ["Gifts"]);
    await P.drop(file("a.csv", ing("Ion", out("2026-10-03", "500,00", "Maria"))), file("b.csv", ing("Alt", inn("2026-10-03", "500,00", "Ion"))));
    P.pickWallet("a.csv", "A · RON"); P.pickWallet("b.csv", "B · RON");
    expect(P.allRows().map(state)).toEqual([["out", 50000, "transfer", true, "out"], ["in", 50000, "income", false, "in"]]);
    P.change(P.allRows()[0], "other", P.key("C · RON")); // the select says "→ C"
    expect.soft(P.records()[0], "the row after choosing → C").toEqual(["2026-10-03", "transfer", "A", "RON", "500.00", "", "Transfer Home'Bank · Maria", "C", "RON", "500.00"]);

    const Q = loadPage({ pdfs: { rev: [
      revolutPage("EUR", ["€100.00", "€100.00", "€0.00", "€0.00"], [revOut("Nov 3, 2026", "Exchanged to RON", "€100.00", "€0.00"), [[360, "497.00 RON"]]]),
      revolutPage("RON", ["0.00 RON", "0.00 RON", "497.00 RON", "497.00 RON"], [revIn("Nov 3, 2026", "Exchanged to RON", "497.00 RON", "497.00 RON"), [[360, "€100.00"]]]),
    ] } });
    Q.config(["E · EUR", "R · RON"], ["Other"], ["Gifts"]);
    await Q.drop(file("rev.pdf", "pdf:rev"));
    Q.pickWallet("rev.pdf · EUR", "E · EUR"); Q.pickWallet("rev.pdf · RON", "R · RON");
    const [eur] = Q.allRows();
    expect(state(eur)).toEqual(["out", 10000, "transfer", true, "out"]);
    Q.change(eur, "otherAmount", "495.00");
    expect.soft(plain([eur.kind, eur.other, eur.otherMinor]), "the exchange after typing 495.00").toEqual(["transfer", Q.key("R · RON"), 49500]);
  });

  it("STMT-7: \"Only from\" leaves out both sides of an earlier transfer, whichever statement comes first", async () => {
    const maria = file("maria.csv", ing("Maria", inn("2026-10-03", "500,00", "Ion Popescu"))), ion = file("ion.csv", ing("Ion Popescu", out("2026-10-03", "500,00", "Maria")));
    for (const files of [[ion, maria], [maria, ion]]) {
      const P = loadPage();
      P.config(["A · RON", "B · RON"], ["Food"], ["Salary"]);
      await P.drop(...files);
      P.pickWallet("maria.csv", "A · RON"); P.pickWallet("ion.csv", "B · RON");
      expect(P.allRows().filter((r: Any) => r.pair)).toHaveLength(2);
      P.from("2026-11-01");
      expect(P.allRows().filter((r: Any) => r.include).map(state), files.map((f) => f.name).join(", ")).toEqual([]);
    }
  });

  it("STMT-22: a wallet typed in the panel pairs its statement's transfers", async () => {
    const db = mockDb();
    db.store.set("data/users/u1/config", { version: 1, wallets: [{ name: "A", currency: "RON" }], categories: [] });
    const first = loadPage({ db });
    await first.settle();
    const files = [file("a.csv", ing("Ion Popescu", out("2026-10-03", "500,00", "Maria"))), file("b.csv", ing("Maria Pop", inn("2026-10-03", "500,00", "Ion Popescu")))];
    // the account's wallet is remembered, but no longer in the list
    db.store.set("data/users/u1/memory/accounts/" + first.Core.signatureId(first.Core.accountSignature({ bank: "ING", name: "Maria Pop" })), { label: "ING", wallet: { name: "B", currency: "RON" }, lastUsedAt: null });
    const P = loadPage({ db });
    await P.settle();
    await P.drop(...files);
    P.pickWallet("a.csv", "A · RON");
    P.fire("open-setup", "click", {});
    P.el("setup-wallet-name").value = "B"; P.el("setup-wallet-currency").value = "RON";
    P.fire("setup-wallet-form", "submit", {});
    expect(P.byName("b.csv").wallet).toBe(P.key("B · RON"));
    expect(P.allRows().map(state)).toEqual([["out", 50000, "transfer", true, "out"], ["in", 50000, "income", false, "in"]]);
  });
});

describe("rows and cards", () => {
  it("STMT-6: Undo of \"Apply my choice\" puts the other rows back and nothing else", async () => {
    // (1) the choice was a transfer, so the other card row was paired with the money coming in
    const P = loadPage();
    P.config(["A · RON", "N26 · RON"], ["Food"], ["Salary"]);
    await P.drop(
      file("a.csv", ing("Ion Popescu", card("2026-10-03", "500,00", "N26 TOPUP"), card("2026-10-10", "70,00", "N26 TOPUP"))),
      file("b.csv", ing("Alt Cineva", inn("2026-10-03", "500,00", "card"), inn("2026-10-10", "70,00", "card"))),
    );
    P.pickWallet("a.csv", "A · RON"); P.pickWallet("b.csv", "N26 · RON");
    P.change(P.allRows()[0], "kind", "transfer"); P.change(P.allRows()[0], "other", P.key("N26 · RON"));
    P.pressToast();
    expect.soft(P.allRows().map(state), "after Undo").toEqual([
      ["out", 50000, "transfer", true, "out"], ["out", 7000, "expense", true, null], ["in", 50000, "income", false, "in"], ["in", 7000, "income", true, null],
    ]);
    // (2) a row unticked by hand after the choice
    const Q = loadPage();
    Q.config(["A · RON"], ["Food"]);
    await Q.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "500,00", "MEGA"), card("2026-10-10", "70,00", "MEGA"))));
    Q.pickWallet("a.csv", "A · RON");
    Q.change(Q.allRows()[0], "category", "Food");
    Q.change(Q.allRows()[1], "include", false);
    Q.pressToast();
    expect.soft(Q.allRows()[1].include, "the row the user unticked").toBe(false);
  });

  it("STMT-12: Remove takes away one currency of a Revolut statement, the first card like the others", async () => {
    const pdfs = { rev: [
      revolutPage("RON", ["100.00 RON", "50.00 RON", "0.00 RON", "50.00 RON"], [revOut("Nov 2, 2026", "Lidl", "50.00 RON", "50.00 RON")]),
      revolutPage("EUR", ["€100.00", "€50.00", "€0.00", "€50.00"], [revOut("Nov 3, 2026", "Aldi", "€50.00", "€50.00")]),
    ] };
    for (const [remove, keep] of [["rev.pdf · EUR", "rev.pdf · RON"], ["rev.pdf · RON", "rev.pdf · EUR"]]) {
      const P = loadPage({ pdfs });
      await P.drop(file("rev.pdf", "pdf:rev"));
      P.cardButton(remove, "remove");
      expect(P.S.files.map((f: Any) => f.displayName || f.name), `after Remove on ${remove}`).toEqual([keep]);
    }
  });

  it("STMT-21: a wallet removed in another tab asks for a wallet again instead of a dead Download button", async () => {
    const db = mockDb();
    db.store.set("data/users/u1/config", { version: 1, wallets: [{ name: "A", currency: "RON" }, { name: "B", currency: "RON" }], categories: [{ name: "Food", kind: "expense" }] });
    const P = loadPage({ db }), other = loadPage({ db });
    await P.settle(); await other.settle();
    await P.drop(file("a.csv", ing("Ion Popescu", out("2026-10-03", "500,00", "Maria"))));
    P.pickWallet("a.csv", "A · RON");
    P.change(P.allRows()[0], "category", "Food");
    expect(plain(P.blockers())).toEqual([]);
    other.fire("open-setup", "click", {});
    other.fire("setup", "click", { target: { closest: () => ({ id: "", dataset: { act: "del-wallet", key: P.key("A · RON") } }) } });
    await until(() => P.S.config.wallets.length === 1);
    expect(plain(P.S.config.wallets)).toEqual([{ name: "B", currency: "RON" }]);
    expect(plain(P.blockers())).toEqual(["Choose a wallet for a.csv."]);
  });
});

describe("suggestions and remembered choices", () => {
  it("STMT-11: removing a statement while categories are suggested does not end suggestions for good", async () => {
    const word = (i: number) => String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)) + "x";
    const from = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => out("2026-10-03", `${a + i + 1},00`, word(a + i)));
    let release = () => {};
    const P = loadPage({ claude: async () => { await new Promise<void>((r) => { release = r; }); return { suggestions: [] }; } });
    P.config(["A · RON"], ["Food"]);
    // two calls are needed: 150 merchants at a time
    P.addFiles([file("a.csv", ing("Ion A", ...from(0, 150))), file("b.csv", ing("Ion B", ...from(150, 200)))]);
    await until(() => P.S.suggest.running);
    expect(plain([P.S.suggest.running, P.S.suggest.total])).toEqual([true, 200]);
    const others = process.listeners("unhandledRejection"), errors: string[] = [];
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", (e) => errors.push(String(e)));
    try {
      P.cardButton("b.csv", "remove");
      release();
      await until(() => !P.S.suggest.running);
    } finally {
      process.removeAllListeners("unhandledRejection");
      others.forEach((l) => process.on("unhandledRejection", l));
    }
    expect.soft(errors).toEqual([]);
    expect.soft(P.S.suggest.running, "still \"running\", so the Suggest button stays hidden").toBe(false);
  });

  it("STMT-14: a remembered choice applies when the lists or the memory arrive after the statement", async () => {
    const rule = { key: "mega", merchant: "MEGA", kind: "expense", category: "Food", confirmations: 3 };
    // (1) the rule's category arrives with the tracker's lists
    const db = mockDb();
    db.store.set("data/users/u1/memory/rules/m-mega_out", rule);
    const P = loadPage({ db, claude: suggest({ MEGA: "Fun" }) });
    await P.settle();
    await P.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "50,00", "MEGA"))));
    P.useContext(context(["A · RON"], ["Food", "Fun"]));
    await P.settle();
    P.fire("suggest-run", "click", {});
    await P.settle();
    expect.soft(plain(P.allRows().map((r: Any) => [r.category, r.status])), "after \"Use these\"").toEqual([["Food", "remembered"]]);
    // (2) the memory itself is late: "Keep working; they apply when they arrive."
    const late = mockDb({ loadDelay: 500 });
    late.store.set("data/users/u1/config", { version: 1, wallets: [{ name: "A", currency: "RON" }], categories: [{ name: "Food", kind: "expense" }] });
    late.store.set("data/users/u1/memory/rules/m-mega_out", rule);
    const Q = loadPage({ db: late, speed: 100 }); // the page's 10 seconds are 100 ms here
    await wait(5);
    Q.addFiles([file("a.csv", ing("Ion Popescu", card("2026-10-03", "50,00", "MEGA")))]);
    await until(() => Q.allRows().length > 0);
    expect(Q.text("notices")).toContain("Keep working; they apply when they arrive.");
    await until(() => Q.S.rules.size > 0);
    await Q.settle();
    expect(Q.S.rules.size).toBe(1);
    expect.soft(plain(Q.allRows().map((r: Any) => [r.category, r.status])), "after the memory arrived").toEqual([["Food", "remembered"]]);
  });

  it("STMT-15: \"Suggest categories\" asks again for a row whose category left the list", async () => {
    const P = loadPage({ claude: suggest({ MEGA: "Fun" }) });
    await P.settle();
    P.config(["A · RON"], ["Food", "Fun"]);
    await P.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "50,00", "MEGA"))));
    P.pickWallet("a.csv", "A · RON");
    expect(P.allRows()[0].category).toBe("Fun");
    P.useContext(context(["A · RON"], ["Food", "Leisure"])); // Fun was renamed in the tracker
    await P.settle();
    expect(plain(P.blockers())).toEqual(["1 row needs a choice (or untick them)."]);
    expect(P.rowsToSuggest(true)).toHaveLength(1); // it was 0: "Every row has a category or a remembered choice."
  });

  it("STMT-27: a row nobody decided follows its merchant's rule when the rule or a wallet changes", async () => {
    const db = mockDb(), rules = "data/users/u1/memory/rules/";
    db.store.set("data/users/u1/config", { version: 1, wallets: ["A", "B"].map((name) => ({ name, currency: "RON" })), categories: ["Food", "Fun"].map((name) => ({ name, kind: "expense" })) });
    db.store.set(rules + "m-maria_out", { key: "maria", merchant: "Maria", kind: "transfer", toWallet: { name: "B", currency: "RON" }, direction: "out", confirmations: 3 });
    db.store.set(rules + "m-mega_out", { key: "mega", merchant: "MEGA", kind: "expense", category: "Food", confirmations: 1 });
    const P = loadPage({ db });
    await P.settle();
    await P.drop(file("a.csv", ing("Ion Popescu", out("2026-10-03", "500,00", "Maria"), card("2026-10-03", "50,00", "MEGA"))));
    P.pickWallet("a.csv", "B · RON"); // the wrong one first: a transfer from B to B is none
    P.pickWallet("a.csv", "A · RON");
    expect.soft(plain([P.row("Maria").other, P.row("Maria").status])).toEqual([P.key("B · RON"), "remembered"]);
    // a memory file brings another category for a merchant whose row has the old one; the download must not store that again
    const text = JSON.stringify(P.Core.buildMemoryFile({ wallets: [], categories: [] }, [], [{ key: "mega", merchant: "MEGA", kind: "expense", category: "Fun", confirmations: 5 }], "2026-01-01T00:00:00Z"));
    P.fire("mem-import-file", "change", { target: { files: [file("m.json", text)], value: "" } });
    await P.settle();
    expect.soft(P.row("MEGA").category).toBe("Fun");
    await P.saveCsv();
    expect(plain([P.S.rules.get("m-mega_out").category, P.S.rules.get("m-mega_out").confirmations])).toEqual(["Fun", 5]);
  });
});
