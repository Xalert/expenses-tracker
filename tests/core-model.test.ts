// Model-based check of the core services: random operations (entries, transfers, wallets, groups, categories, tags, bulk
// edits, reconciling) run against a naive in-memory model too, and everything the lists show is compared every 25 steps.
// A failure names its seed: `MODEL_SEED=17 MODEL_RUNS=1 npx vitest run tests/core-model.test.ts` runs that one alone, and a
// larger MODEL_RUNS looks further than the suite does.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { isServiceError, ServiceError } from "@/lib/errors";
import { currencyDecimals } from "@/lib/money";
import * as bulk from "@/server/bulk";
import * as cats from "@/server/categories";
import { reconcileWallet } from "@/server/reconcile";
import * as tagsSvc from "@/server/tags";
import * as tx from "@/server/transactions";
import * as tr from "@/server/transfers";
import * as groups from "@/server/wallet-groups";
import * as wal from "@/server/wallets";
import { makeUser, useFreshDb } from "./helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type T = { id: number; kind: string; walletId: number; categoryId: number | null; amount: number; date: string; note: string | null; transferId: number | null; tags: string[] };
type W = { id: number; currency: string; initial: number; archived: boolean; groupId: number };
type C = { id: number; name: string; kind: "expense" | "income"; archived: boolean };
type G = { id: number; archived: boolean };

const NOTES = [null, "Lunch", "lunch 50% off", "a_b", "back\\slash", "Zoë’s café", "ÀÉ", "  spaced  ", "100%", "x".repeat(500), "émile", "日本", "‘q’"];
const TAGS = ["Holiday", "holiday 2026", "ÉTÉ", "été 2", "work", "50%", "a_b", "Ünter", "日本"];
const CUR = ["EUR", "JPY", "KWD", "USD"];

async function run(seed: number, steps: number) {
  const r = rng(seed);
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const pick = <X,>(xs: readonly X[]): X => xs[Math.floor(r() * xs.length)];
  const user = await makeUser(db, `model${seed}@example.com`);
  const other = await makeUser(db, `witness${seed}@example.com`);
  const oWallet = await wal.createWallet(other.id, { name: "W", currency: "EUR", initialBalanceMinor: 5 });
  await tx.createTransaction(other.id, { walletId: oWallet.id, kind: "expense", categoryId: other.cat("Food"), amountMinor: 7, date: "2026-03-03", tags: ["work"] });
  const otherTx = (await tx.listTransactions(other.id)).items[0];

  const W = new Map<number, W>();
  const G = new Map<number, G>();
  const C = new Map<number, C>();
  let X: T[] = [];
  const syncBasics = async () => {
    G.clear();
    for (const g of await groups.listWalletGroups(user.id)) G.set(g.id, { id: g.id, archived: g.archivedAt !== null });
    C.clear();
    for (const c of await cats.listCategories(user.id, undefined, { includeArchived: true })) C.set(c.id, { id: c.id, name: c.name, kind: c.kind, archived: c.archivedAt !== null });
  };
  await syncBasics();
  const date = () => `2026-${String(int(1, 4)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}`;
  const amount = () => pick([1, 5, 99, 100, 1250, 12345, 999999, int(1, 5000)]);
  const closed = (w: W) => w.archived || G.get(w.groupId)!.archived;
  const tagSet = () => (r() < 0.5 ? [] : Array.from({ length: int(1, 3) }, () => pick(TAGS)));
  const norm = (names: string[]) => {
    const seen = new Map<string, string>();
    for (const n of names) if (!seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
    return [...seen.values()];
  };
  const canonical = async (names: string[]) => {
    const all = await tagsSvc.listTags(user.id);
    return names.map((n) => all.find((t) => t.name.toLowerCase() === n.toLowerCase())!.name).sort();
  };

  const attempt = async (label: string, shouldFail: boolean | null, f: () => Promise<void>) => {
    try {
      await f();
    } catch (err) {
      if (!isServiceError(err)) throw new Error(`seed ${seed} ${label}: unexpected ${(err as Error).message}`, { cause: err });
      if (shouldFail === false) throw new Error(`seed ${seed} ${label}: refused (${err.message}) but should work`);
      return;
    }
    if (shouldFail === true) throw new Error(`seed ${seed} ${label}: accepted but should be refused`);
  };

  const legFilter = (f: tx.TransactionFilters) => (t: T) => {
    const w = W.get(t.walletId)!;
    if (f.walletId !== undefined ? t.walletId !== f.walletId : f.groupId !== undefined && w.groupId !== f.groupId) return false;
    if (f.kind === "transfer" ? t.transferId === null : f.kind !== undefined && t.kind !== f.kind) return false;
    if (f.categoryIds?.length && !f.categoryIds.includes(t.categoryId ?? -1)) return false;
    if (f.from !== undefined && t.date < f.from) return false;
    if (f.to !== undefined && t.date > f.to) return false;
    if (f.from === undefined && f.to === undefined && f.month !== undefined && t.date.slice(0, 7) !== f.month) return false;
    const major = t.amount / 10 ** currencyDecimals(w.currency);
    if (f.minAmount !== undefined && major < Number(f.minAmount)) return false;
    if (f.maxAmount !== undefined && major > Number(f.maxAmount)) return false;
    const q = f.q?.trim().toLowerCase();
    if (q) {
      const hay = [t.note ?? "", t.categoryId === null ? "" : C.get(t.categoryId)!.name, ...t.tags];
      if (!hay.some((h) => h.toLowerCase().includes(q))) return false;
    }
    return true;
  };
  const randomFilter = (): tx.TransactionFilters => {
    const f: tx.TransactionFilters = {};
    if (r() < 0.3 && W.size) f.walletId = pick([...W.keys()]);
    if (r() < 0.3) f.groupId = pick([...G.keys()]);
    if (r() < 0.3) f.kind = pick(["expense", "income", "transfer"] as const);
    if (r() < 0.3) f.categoryIds = [pick([...C.keys()]), pick([...C.keys()])];
    if (r() < 0.3) f.month = `2026-0${int(1, 4)}`;
    if (r() < 0.2) f.from = date();
    if (r() < 0.2) f.to = date();
    if (r() < 0.2) f.minAmount = pick(["0", "1", "12.5", "12.345", "50"]);
    if (r() < 0.2) f.maxAmount = pick(["60", "99.99", "1000", "12345.678"]);
    if (r() < 0.3) f.q = pick(["LUNCH", "50%", "a_b", "\\", "é", "É", "ZOË", "zoë", "holiday", "food", "日", "   ", "’", "Balance"]);
    return f;
  };

  const compare = async () => {
    const today = date();
    const list = await wal.listWallets(user.id, { includeArchived: true, balanceOn: today });
    expect(list.length).toBe(W.size);
    for (const w of list) {
      const m = W.get(w.id)!;
      const net = (ok: (t: T) => boolean) =>
        X.filter((t) => t.walletId === w.id && ok(t)).reduce((s, t) => s + (t.kind === "income" || t.kind === "transfer_in" ? t.amount : -t.amount), 0);
      expect([w.balanceMinor, w.laterChangeMinor, w.transactionCount], `seed ${seed} wallet ${w.id}`).toEqual([
        m.initial + net((t) => t.date <= today), net((t) => t.date > today), X.filter((t) => t.walletId === w.id).length,
      ]);
    }
    for (let i = 0; i < 6; i++) {
      const f = randomFilter();
      const want = X.filter(legFilter(f)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
      const { items, total } = await tx.listTransactions(user.id, { ...f, limit: 200 });
      expect(total, `seed ${seed} filter ${JSON.stringify(f)}`).toBe(want.length);
      expect(items.map((x) => x.id), `seed ${seed} filter ${JSON.stringify(f)}`).toEqual(want.slice(0, 200).map((x) => x.id));
      for (const it of items) {
        const m = want.find((x) => x.id === it.id)!;
        expect([it.kind, it.walletId, it.categoryId, it.amountMinor, it.date, it.note, it.transferId, [...it.tags].sort()]).toEqual([m.kind, m.walletId, m.categoryId, m.amount, m.date, m.note, m.transferId, [...m.tags].sort()]);
        if (m.transferId !== null) {
          const o = X.find((x) => x.transferId === m.transferId && x.id !== m.id)!;
          expect(it.counterparty).toMatchObject({ walletId: o.walletId, amountMinor: o.amount });
        }
      }
      const dates = [...new Set(want.map((x) => x.date))];
      const totals = await tx.listDayTotals(user.id, f, dates);
      const naive = new Map<string, number>();
      for (const t of want) {
        const k = `${t.date} ${W.get(t.walletId)!.currency}`;
        naive.set(k, (naive.get(k) ?? 0) + (t.kind === "income" || t.kind === "transfer_in" ? t.amount : -t.amount));
      }
      expect(Object.fromEntries(totals.map((d) => [`${d.date} ${d.currency}`, d.netMinor]))).toEqual(Object.fromEntries(naive));
    }
    const usage = await cats.listCategoriesWithUsage(user.id, { month: "2026-02", currency: "EUR" });
    for (const c of usage) {
      const mine = X.filter((t) => t.categoryId === c.id);
      const feb = mine.filter((t) => t.date.startsWith("2026-02"));
      expect([c.transactionCount, c.monthCount, c.monthAmountMinor]).toEqual([mine.length, feb.length, feb.filter((t) => W.get(t.walletId)!.currency === "EUR").reduce((s, t) => s + t.amount, 0)]);
    }
    for (const t of await tagsSvc.listTags(user.id)) expect(t.transactionCount, `seed ${seed} tag ${t.name}`).toBe(X.filter((x) => x.tags.includes(t.name)).length);
    expect(await tx.getTransaction(other.id, otherTx.id)).toEqual(otherTx);
  };

  for (let step = 0; step < steps; step++) {
    const op = r();
    const w = W.size ? W.get(pick([...W.keys()]))! : null;
    const c = C.get(pick([...C.keys()]))!;
    if (!w || (op < 0.03 && W.size < 8)) {
      const currency = pick(CUR);
      const initial = int(-5000, 5000);
      const g = G.get(pick([...G.keys()]))!;
      await attempt("createWallet", g.archived, async () => {
        const v = await wal.createWallet(user.id, { name: pick(["Cash", "Bank", "bank"]), currency, initialBalanceMinor: initial, groupId: g.id });
        W.set(v.id, { id: v.id, currency, initial, archived: false, groupId: g.id });
      });
    } else if (op < 0.33) {
      const tags = tagSet();
      const kind = r() < 0.9 ? c.kind : c.kind === "expense" ? "income" : "expense";
      const input = { walletId: w.id, kind: kind as "expense", categoryId: c.id, amountMinor: amount(), date: date(), note: pick(NOTES), tags };
      await attempt("create", closed(w) || c.archived || kind !== c.kind, async () => {
        const v = await tx.createTransaction(user.id, input);
        X.push({ id: v.id, kind, walletId: w.id, categoryId: c.id, amount: input.amountMinor, date: input.date, note: input.note?.trim() || null, transferId: null, tags: await canonical(norm(tags)) });
      });
    } else if (op < 0.43 && X.length) {
      const t = pick(X);
      const tags = r() < 0.5 ? undefined : tagSet();
      const input = { walletId: w.id, kind: c.kind, categoryId: c.id, amountMinor: amount(), date: date(), note: pick(NOTES), tags };
      const bad = t.transferId !== null || (closed(w) && w.id !== t.walletId) || (c.archived && c.id !== t.categoryId);
      await attempt("update", bad, async () => {
        await tx.updateTransaction(user.id, t.id, input);
        Object.assign(t, { kind: c.kind, walletId: w.id, categoryId: c.id, amount: input.amountMinor, date: input.date, note: input.note?.trim() || null }, tags ? { tags: await canonical(norm(tags)) } : {});
      });
      await attempt("foreign update", true, async () => { await tx.updateTransaction(other.id, t.id, { ...input, tags: undefined }); });
    } else if (op < 0.46 && X.length) {
      const t = pick(X);
      await attempt("delete", t.transferId !== null, async () => { await tx.deleteTransaction(user.id, t.id); X = X.filter((x) => x !== t); });
    } else if (op < 0.56) {
      const to = W.get(pick([...W.keys()]))!;
      const sent = amount(), got = amount(), d = date(), note = pick(NOTES);
      await attempt("transfer", w.id === to.id || closed(w) || closed(to), async () => {
        const v = await tr.createTransfer(user.id, { fromWalletId: w.id, toWalletId: to.id, amountMinor: sent, receivedAmountMinor: got, date: d, note });
        const legs = (await tx.listTransactions(user.id, { kind: "transfer", limit: 200, from: d, to: d })).items.filter((x) => x.transferId === v.id);
        expect(legs.length).toBe(2);
        for (const l of legs) X.push({ id: l.id, kind: l.kind, walletId: l.kind === "transfer_out" ? w.id : to.id, categoryId: null, amount: l.kind === "transfer_out" || w.currency === to.currency ? sent : got, date: d, note: note?.trim() || null, transferId: v.id, tags: [] });
      });
    } else if (op < 0.62 && X.some((x) => x.transferId !== null)) {
      const t = pick(X.filter((x) => x.transferId !== null));
      const legs = X.filter((x) => x.transferId === t.transferId);
      const out = legs.find((x) => x.kind === "transfer_out")!, inn = legs.find((x) => x.kind === "transfer_in")!;
      const swap = r() < 0.3;
      const from = swap ? W.get(inn.walletId)! : w;
      const to = swap ? W.get(out.walletId)! : W.get(pick([...W.keys()]))!;
      const used = (x: W) => x.id === out.walletId || x.id === inn.walletId;
      const sent = amount(), got = amount(), d = date(), note = pick(NOTES);
      if (r() < 0.25) {
        await attempt("deleteTransfer", false, async () => { await tr.deleteTransfer(user.id, t.transferId!); X = X.filter((x) => x.transferId !== t.transferId); });
      } else {
        await attempt("updateTransfer", from.id === to.id || (closed(from) && !used(from)) || (closed(to) && !used(to)), async () => {
          await tr.updateTransfer(user.id, t.transferId!, { fromWalletId: from.id, toWalletId: to.id, amountMinor: sent, receivedAmountMinor: got, date: d, note });
          Object.assign(out, { walletId: from.id, amount: sent, date: d, note: note?.trim() || null });
          Object.assign(inn, { walletId: to.id, amount: from.currency === to.currency ? sent : got, date: d, note: note?.trim() || null });
        });
      }
    } else if (op < 0.66) {
      if (r() < 0.5) { await (w.archived ? wal.unarchiveWallet : wal.archiveWallet)(user.id, w.id); w.archived = !w.archived; }
      else await attempt("deleteWallet", X.some((t) => t.walletId === w.id), async () => { await wal.deleteWallet(user.id, w.id); W.delete(w.id); });
    } else if (op < 0.72) {
      const g = G.get(pick([...G.keys()]))!;
      const k = r();
      const openOthers = [...G.values()].filter((x) => x.id !== g.id && !x.archived).length;
      if (k < 0.3) await attempt("createGroup", null, async () => { await groups.createWalletGroup(user.id, { name: pick(["Home", "home", "Biz", "Été", "ÉTÉ"]), walletIds: r() < 0.5 ? [w.id] : [] }); });
      else if (k < 0.5) await attempt("moveWallets", g.archived, async () => { await groups.moveWalletsToGroup(user.id, g.id, [w.id]); });
      else if (k < 0.7) await attempt("archiveGroup", !g.archived && openOthers === 0, async () => { await groups.archiveWalletGroup(user.id, g.id); });
      else if (k < 0.85) await attempt("unarchiveGroup", false, async () => { await groups.unarchiveWalletGroup(user.id, g.id); });
      else if (k < 0.95) await groups.moveWalletGroup(user.id, g.id, pick(["up", "down"] as const));
      else await attempt("deleteGroup", [...W.values()].some((x) => x.groupId === g.id) || (!g.archived && openOthers === 0), async () => { await groups.deleteWalletGroup(user.id, g.id); });
      await syncBasics();
      for (const v of await wal.listWallets(user.id, { includeArchived: true })) W.get(v.id)!.groupId = v.groupId;
    } else if (op < 0.82) {
      const k = r();
      const uses = X.filter((t) => t.categoryId === c.id);
      if (k < 0.3) await attempt("createCategory", null, async () => { await cats.createCategory(user.id, { name: pick(["Fun", "fun", "Été", "ÉTÉ", "Food"]), kind: pick(["expense", "income"] as const) }); });
      else if (k < 0.45) await attempt("rename", null, async () => { await cats.renameCategory(user.id, c.id, { name: pick(["Fun", "FOOD", "Straße", "Trips"]) }); });
      else if (k < 0.65) await (c.archived ? cats.unarchiveCategory : cats.archiveCategory)(user.id, c.id);
      else if (k < 0.75) await attempt("kind", uses.length > 0 ? true : null, async () => { await cats.changeCategoryKind(user.id, c.id, { kind: c.kind === "expense" ? "income" : "expense" }); });
      else {
        const to = C.get(pick([...C.keys()]))!;
        const byName = r() < 0.3;
        const bad = uses.length > 0 && !byName && (to.id === c.id || to.kind !== c.kind || to.archived);
        await attempt("deleteCategory", bad ? true : byName ? null : false, async () => {
          const res = await cats.deleteCategory(user.id, c.id, byName ? { moveToNewCategoryName: pick(["Moved", "Moved 2", "Food"]) } : { moveToCategoryId: to.id });
          expect(res.movedTransactions).toBe(uses.length);
          for (const t of uses) t.categoryId = res.movedTo!.id;
        });
      }
      await syncBasics();
    } else if (op < 0.88) {
      const all = await tagsSvc.listTags(user.id);
      if (all.length) {
        const t = pick(all);
        if (r() < 0.6) {
          const name = pick([...TAGS, "HOLIDAY", "merged"]);
          const target = all.find((x) => x.id !== t.id && x.name.toLowerCase() === name.toLowerCase());
          await tagsSvc.renameTag(user.id, t.id, { name });
          const final = target?.name ?? name;
          for (const x of X) if (x.tags.includes(t.name)) x.tags = [...new Set([...x.tags.filter((n) => n !== t.name), final])];
        } else {
          await tagsSvc.deleteTag(user.id, t.id);
          for (const x of X) x.tags = x.tags.filter((n) => n !== t.name);
        }
      }
    } else if (op < 0.96 && X.length) {
      const byFilter = r() < 0.5;
      const f = randomFilter();
      const ids = Array.from({ length: int(1, 8) }, () => pick(X).id);
      const target: bulk.BulkTarget = byFilter ? { filters: f } : { ids };
      const hit = X.filter(byFilter ? legFilter(f) : (t) => ids.includes(t.id));
      const entries = hit.filter((t) => t.transferId === null);
      const k = r();
      if (k < 0.3) {
        await attempt("bulkDelete", hit.length === 0 || hit.length > 40, async () => {
          if (hit.length > 40) throw new ServiceError("VALIDATION", "Left out: a large delete would empty the model.");
          const res = await bulk.bulkDelete(user.id, target);
          const tids = new Set(hit.filter((t) => t.transferId !== null).map((t) => t.transferId));
          expect(res).toEqual({ entries: entries.length, transfers: tids.size });
          X = X.filter((t) => !entries.includes(t) && !(t.transferId !== null && tids.has(t.transferId)));
        });
      } else if (k < 0.6) {
        const ofKind = entries.filter((t) => t.kind === c.kind);
        await attempt("bulkSetCategory", hit.length === 0 || c.archived || ofKind.length === 0, async () => {
          const res = await bulk.bulkSetCategory(user.id, target, c.id);
          expect(res.changed).toBe(ofKind.filter((t) => t.categoryId !== c.id).length);
          for (const t of ofKind) t.categoryId = c.id;
        });
      } else if (k < 0.85) {
        const name = pick(TAGS);
        await attempt("bulkAddTag", entries.length === 0, async () => {
          const res = await bulk.bulkAddTag(user.id, target, name);
          for (const t of entries) if (!t.tags.includes(res.tag.name)) t.tags.push(res.tag.name);
        });
      } else {
        const all = await tagsSvc.listTags(user.id);
        if (all.length) {
          const t = pick(all);
          await attempt("bulkRemoveTag", entries.length === 0, async () => {
            const res = await bulk.bulkRemoveTag(user.id, target, t.id);
            expect(res.removed).toBe(entries.filter((x) => x.tags.includes(t.name)).length);
            for (const x of entries) x.tags = x.tags.filter((n) => n !== t.name);
          });
        }
      }
    } else {
      const d = date();
      const actual = int(-9000, 9000);
      const tracked = w.initial + X.filter((t) => t.walletId === w.id && t.date <= d).reduce((s, t) => s + (t.kind === "income" || t.kind === "transfer_in" ? t.amount : -t.amount), 0);
      await attempt("reconcile", closed(w), async () => {
        const res = await reconcileWallet(user.id, w.id, { actualBalanceMinor: actual, date: d }, { today: "2026-12-31" });
        expect([res.trackedBalanceMinor, res.differenceMinor]).toEqual([tracked, actual - tracked]);
        if (res.transaction) X.push({ id: res.transaction.id, kind: res.transaction.kind, walletId: w.id, categoryId: res.transaction.categoryId, amount: Math.abs(actual - tracked), date: d, note: null, transferId: null, tags: [] });
      });
      await syncBasics();
    }
    if (step % 25 === 24) await compare();
  }
  await compare();
}

const FIRST = Number(process.env.MODEL_SEED ?? 1);
const RUNS = Number(process.env.MODEL_RUNS ?? 3);
describe("core services against a naive model", () => {
  for (let s = FIRST; s < FIRST + RUNS; s++) it(`seed ${s}`, async () => run(s, 400), 60_000);
});
