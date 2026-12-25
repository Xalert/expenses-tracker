// Bug sweep 2026-12-24 (STMT): the Statement Importer's memory while writes are still on their way (one db write at a
// time, each followed by a snapshot, as on claude.ai; `mockDb`'s latency is the time of one write) and while it is still
// loading. One test per finding, named by its ID.
import { expect, it } from "vitest";
import { card, context, file, ing, loadCore, loadPage, mockDb, plain, type Any } from "./S24-STMT-page";

const core = loadCore();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Until the page's queue of writes is empty. */
const written = async (db: Any) => { for (let n = -1; n !== db.writes.length; ) { n = db.writes.length; await wait(150); } };
const click = (dataset: Record<string, string>, id = "") => ({ target: { closest: () => ({ id, dataset }) } });
/** 676 merchants, "aashop", "bashop", …: letters only, because a merchant key drops digits. */
const shop = (i: number) => String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)) + "shop";
const rule = (key: string) => ({ key, merchant: key, kind: "expense", category: "Food", toWallet: null, direction: null, confirmations: 2, lastUsedAt: null });
const USER = "data/users/u1";
/** A store with a wallet list and, in packs, imported rules. */
const storeWith = (o: Any, wallets: string[], rules: string[] = []) => {
  const db = mockDb(o);
  db.store.set(`${USER}/config`, { version: 1, wallets: wallets.map((name) => ({ name, currency: "RON" })), categories: [{ name: "Food", kind: "expense" }] });
  core.buildPacks(rules.map(rule), "2026-01-01T00:00:00Z").forEach((p: Any, i: number) => db.store.set(`${USER}/memory/packs/${core.packDocId(i)}`, plain(p)));
  return db;
};
/** The merchants the store holds a rule for. */
const stored = (db: Any): string[] => [...db.store.entries()].flatMap(([path, v]: [string, Any]) => (path.includes("/packs/") ? v.rules.map((r: Any) => r.key) : path.includes("/rules/") ? [v.key] : []));

it("STMT-8: a snapshot of an older write does not undo what the user did since", async () => {
  // (1) Two imported rules deleted one after the other: 676 rules are three documents, all written again for each delete.
  const db = storeWith({ latency: 25 }, [], Array.from({ length: 676 }, (_, i) => shop(i))), gone = [shop(650), shop(1)];
  const P = loadPage({ db });
  await P.settle();
  expect([P.S.rules.size, P.S.packIds.length]).toEqual([676, 3]);
  P.fire("open-memory", "click", {});
  P.fire("memory", "click", click({ act: "del-rule", id: `m-${gone[0]}_out` }));
  await wait(40);
  P.fire("memory", "click", click({ act: "del-rule", id: `m-${gone[1]}_out` }));
  await written(db);
  expect.soft(gone.filter((k) => stored(db).includes(k)), "deleted rules that are stored again").toEqual([]);

  // (2) "Forget everything" while an "Accept all" is still being written.
  const busy = storeWith({ latency: 10 }, ["A"]), names = Array.from({ length: 40 }, (_, i) => shop(i));
  const Q = loadPage({ db: busy, claude: () => ({ suggestions: names.map((_, index) => ({ index, category: "Food", kind: "expense", confidence: 0.9, reason: "x" })) }) });
  await Q.settle();
  await Q.drop(file("a.csv", ing("Ion Popescu", ...names.map((n) => card("2026-10-03", "10,00", n)))));
  Q.fire("accept-all", "click", {});
  await wait(100);
  Q.fire("open-memory", "click", {});
  Q.fire("memory", "click", click({}, "forget-yes"));
  await written(busy);
  expect.soft(stored(busy), `rules stored after "${Q.S.ui.memMsg}"`).toEqual([]);

  // (3) A write the store refused: "the change stays on the page", also after the next write that works.
  const full = storeWith({ latency: 5, fail: (path: string, op: string) => (op === "set" && path.includes("m-mega") ? "quota_exceeded" : undefined) }, ["A"]);
  const R = loadPage({ db: full });
  await R.settle();
  await R.drop(file("a.csv", ing("Ion Popescu", card("2026-10-03", "50,00", "MEGA"), card("2026-10-04", "5,00", "LIDL"))));
  R.change(R.row("MEGA"), "category", "Food");
  await written(full);
  R.change(R.row("LIDL"), "category", "Food");
  await written(full);
  expect.soft([...R.S.rules.keys()].sort(), "rules on the page").toEqual(["m-lidl_out", "m-mega_out"]);
});

it("STMT-26: what is done while the memory loads does not overwrite what is stored", async () => {
  const load = async (db: Any, act: (P: Any) => void) => {
    const P = loadPage({ db });
    await wait(5);
    expect(P.S.memory).toBe("pending");
    act(P);
    await wait(60);
    await written(db);
    return P;
  };
  const wallets = (db: Any) => db.store.get(`${USER}/config`).wallets.map((w: Any) => w.name);

  // a wallet typed that turns out to be stored already
  const typed = storeWith({ loadDelay: 50 }, ["A", "B"]);
  await load(typed, (P) => {
    P.fire("open-setup", "click", {});
    P.el("setup-wallet-name").value = "A"; P.el("setup-wallet-currency").value = "RON";
    P.fire("setup-wallet-form", "submit", {});
  });
  expect(wallets(typed)).toEqual(["A", "B"]);

  // "Use these" replaces the lists, then as at any other time
  const used = storeWith({ loadDelay: 50 }, ["A", "B"]);
  await load(used, (P) => P.useContext(context(["A · RON", "C · RON"], ["Food"])));
  expect(wallets(used)).toEqual(["A", "C"]);

  // a memory file: its rules go into the same documents as the stored ones, so it has to wait
  const imported = storeWith({ loadDelay: 50 }, ["A"], ["lidl", "mega"]);
  const text = JSON.stringify(core.buildMemoryFile({ wallets: [], categories: [] }, [], [rule("penny")], "2026-01-01T00:00:00Z"));
  const P = await load(imported, (Q) => Q.fire("mem-import-file", "change", { target: { files: [file("m.json", text)], value: "" } }));
  expect(stored(imported)).toEqual(["lidl", "mega"]);
  expect(P.S.ui.memMsg).toContain("still loading");
  P.fire("mem-import-file", "change", { target: { files: [file("m.json", text)], value: "" } });
  await written(imported);
  expect(stored(imported).sort()).toEqual(["lidl", "mega", "penny"]);
});
