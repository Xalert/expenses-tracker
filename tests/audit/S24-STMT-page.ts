// Helper for the S24-STMT tests (not a test itself): the Statement Importer page (tools/statement-importer/index.html,
// unchanged) booted in a Node VM. Rendering is NOT stubbed: the page writes its HTML into fake elements, so a test can
// read what a card, a row or the totals say. Claude, the database, downloads and pdf.js are fakes given by the test.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any;

const HTML = fs.readFileSync(path.resolve(import.meta.dirname, "../../tools/statement-importer/index.html"), "utf8");
const CORE = /<script id="importer-core">([\s\S]*?)<\/script>/.exec(HTML)![1];
const PAGE = HTML.slice(HTML.indexOf("<script>\n(function () {") + "<script>".length, HTML.lastIndexOf("</script>"));
const MARKUP = HTML.slice(0, HTML.indexOf('<script id="importer-core">'));
const STATIC_IDS = new Set([...MARKUP.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

/** Give currencies the decimals another browser's own data has, e.g. `{ HUF: 2 }` for Firefox and Safari. */
function patchDecimals(target: { NumberFormat: Any }, decimals: Record<string, number>) {
  const real = target.NumberFormat;
  target.NumberFormat = function (locale: string, o: Any) {
    const f = new real(locale, o), resolved = f.resolvedOptions.bind(f);
    f.resolvedOptions = () => ({ ...resolved(), ...(o?.currency in decimals ? { maximumFractionDigits: decimals[o.currency] } : {}) });
    return f;
  };
}

/** The page's pure core on its own. */
export function loadCore(): Any {
  const context = vm.createContext({});
  vm.runInContext(CORE, context);
  return (context as Any).ImporterCore;
}
/** Values made inside the VM have another realm's prototypes: compare them as plain JSON. */
export const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const EXPOSE = [
  "S", "Core", "addFiles", "allRows", "rowsOf", "fileOf", "walletByKey", "wkey", "displayStatus", "rowProblem", "needsAttention",
  "exportItems", "blockers", "buildCsv", "rowsToSuggest", "saveCsv",
];

export type PageOptions = {
  /** Answers `sample.json`: called with the prompt; return the parsed JSON (or throw `{ code }`). Absent: no Claude. */
  claude?: (prompt: string, opts: Any) => unknown;
  limits?: Any;
  /** The Artifact database (see `mockDb`), with the viewer's id. Absent: session-only memory. */
  db?: Any;
  /** Text items per page for a PDF, by the file's content (`file(name, "pdf:<key>")`). */
  pdfs?: Record<string, Any[][]>;
  downloads?: Any;
  /** Timers run this many times faster (the page's 10 s wait for memory). */
  speed?: number;
  /** Currency decimals as another browser's `Intl` gives them. */
  decimals?: Record<string, number>;
};

/** Boot the page. Returns its internals plus helpers that call the page's own event handlers. */
export function loadPage(o: PageOptions = {}): Any {
  const hooked = PAGE.replace(/\n\s*boot\(\);\s*\n\}\)\(\);\s*$/, `\n  globalThis.__P = { ${EXPOSE.map((n) => `${n}: ${n}`).join(", ")} };\n  boot();\n})();`);
  if (hooked === PAGE) throw new Error("could not hook the page script");

  const els = new Map<string, Any>();
  const makeEl = (id: string) => {
    const listeners = new Map<string, ((e: Any) => void)[]>();
    const classes = new Set<string>();
    const el: Any = {
      id, listeners, classes, attrs: {}, dataset: {}, innerHTML: "", textContent: "", value: "", hidden: false, disabled: false,
      addEventListener: (t: string, fn: (e: Any) => void) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
      setAttribute: (k: string, v: string) => { el.attrs[k] = v; },
      classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), toggle: (c: string, on?: boolean) => (on ? classes.add(c) : classes.delete(c)), contains: (c: string) => classes.has(c) },
      focus() {}, select() {}, scrollIntoView() {}, setCustomValidity() {}, reportValidity() {}, setSelectionRange() {}, contains: () => false,
      click: () => fire(id, "click", {}),
    };
    return el;
  };
  const exists = (id: string) => STATIC_IDS.has(id) || [...els.values()].some((e) => STATIC_IDS.has(e.id) && String(e.innerHTML).includes(`id="${id}"`));
  const document: Any = {
    activeElement: null,
    getElementById(id: string) {
      if (!exists(id)) return null;
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
  };
  const fire = (id: string, type: string, e: Any) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`no element #${id}`);
    (el.listeners.get(type) ?? []).forEach((fn: (e: Any) => void) => fn({ preventDefault() {}, target: el, ...e }));
    if (type === "click" && typeof el.onclick === "function") el.onclick({ target: el });
  };

  const calls: Any[] = [];
  const saved: Any[] = [];
  const sample: Any = async () => { throw { code: "invalid_request" }; };
  sample.json = async (prompt: string, opts: Any) => {
    calls.push({ kind: prompt.startsWith("You assign categories") ? "categorisation" : "extraction", prompt, images: opts.images?.length ?? 0 });
    await Promise.resolve();
    const answer = await o.claude!(prompt, opts);
    opts.onText?.({ text: "…", delta: "…" });
    return plain(answer);
  };
  sample.limits = async () => o.limits ?? { maxPromptBytes: 262144, images: { maxCount: 5, maxInputBytes: 20 * 1024 * 1024, mediaTypes: ["image/jpeg", "image/png"] } };
  const downloads = o.downloads ?? { save: async (req: Any) => { saved.push(req); return { status: "saved" }; } };
  const impl: Any = { sample: o.claude ? sample : null, db: o.db ?? null, user: o.db ? { id: async () => "u1" } : null, downloads };
  const claude = { use: async (name: string) => impl[name] ?? null };

  const pdfjsLib = {
    getDocument: ({ data }: Any) => {
      const key = new TextDecoder().decode(data).replace(/^pdf:/, "");
      const pages = o.pdfs?.[key];
      const promise = pages
        ? Promise.resolve({ numPages: pages.length, destroy() {}, getPage: async (p: number) => ({ getTextContent: async () => ({ items: pages[p - 1] }), cleanup() {} }) })
        : Promise.reject(new Error("no such pdf " + key));
      return { promise };
    },
  };
  const unref = (fn: () => void, ms?: number) => { const t = setTimeout(fn, (ms ?? 0) / (o.speed ?? 1)); (t as Any).unref?.(); return t; };
  const context = vm.createContext({
    window: { claude, pdfjsLib }, document, navigator: {}, setTimeout: unref, clearTimeout, TextEncoder, TextDecoder, Blob, AbortController, console,
  });
  if (o.decimals) patchDecimals(vm.runInContext("Intl", context), o.decimals);
  vm.runInContext(CORE, context);
  vm.runInContext(hooked, context);
  const P = (context as Any).__P;
  const S = P.S;

  const byName = (name: string) => {
    const f = S.files.find((x: Any) => (x.displayName || x.name) === name) ?? S.files.find((x: Any) => x.name === name);
    if (!f) throw new Error(`no statement ${name}`);
    return f;
  };
  const key = (w: string) => { const [name, currency] = w.split(" · "); return P.wkey({ name, currency }); };
  Object.assign(P, {
    calls, saved, fire, el: (id: string) => document.getElementById(id), key, byName,
    /** Until nothing is being read, categorised or written. */
    async settle() {
      for (let i = 0, quiet = 0; i < 4000 && quiet < 6; i++) {
        await new Promise((r) => setImmediate(r));
        const busy = S.sampleState === "pending" || S.memory === "pending" || S.suggest.running || S.files.some((f: Any) => ["queued", "reading", "extracting"].includes(f.status));
        quiet = busy && !S.paused ? 0 : quiet + 1;
      }
    },
    config(wallets: string[], expense: string[] = [], income: string[] = []) {
      S.config.wallets.push(...wallets.map((w) => { const [name, currency] = w.split(" · "); return { name, currency }; }));
      S.config.categories.push(...expense.map((name) => ({ name, kind: "expense" })), ...income.map((name) => ({ name, kind: "income" })));
    },
    /** Drop files and wait until they are read. */
    async drop(...files: Any[]) { await P.settle(); P.addFiles(files); await P.settle(); },
    cardButton(name: string, act: string) { fire("files", "click", { target: { closest: () => ({ dataset: { act, file: String(byName(name).id) } }) } }); },
    pickWallet(name: string, wallet: string | null) { fire("files", "change", { target: { value: wallet ? key(wallet) : "", dataset: { act: "wallet", file: String(byName(name).id) } } }); },
    /** The row whose description contains `text` (in the statement `file` when given). */
    row(text: string, file?: string) {
      const rows = P.allRows().filter((r: Any) => r.description.includes(text) && (!file || byName(file).rowIds.includes(r.id)));
      if (rows.length !== 1) throw new Error(`${rows.length} rows match ${text}`);
      return rows[0];
    },
    change(r: Any, act: string, value: string | boolean) { fire("review-body", "change", { target: { dataset: { row: String(r.id), act }, value, checked: value } }); },
    rowButton(r: Any, act: string) { fire("review-body", "click", { target: { closest: () => ({ dataset: { act, row: String(r.id) }, classList: { toggle() {} }, setAttribute() {} }) } }); },
    from(date: string) { fire("from-date", "change", { target: { value: date } }); },
    applySame(on: boolean) { fire("apply-same", "change", { target: { checked: on } }); },
    /** Load a tracker export's text and press "Use these". */
    useContext(text: string) {
      document.getElementById("setup").hidden = false; S.ui.setupOpen = true;
      document.getElementById("setup-paste").value = text;
      fire("setup-paste-load", "click", {});
      if (!S.ui.trackerPreview) throw new Error(S.ui.setupMsg);
      fire("setup", "click", { target: { closest: () => ({ id: "tracker-use", dataset: {} }) } });
    },
    toast() { const t = document.getElementById("toast"); return t && !t.hidden ? String(t.innerHTML).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : ""; },
    pressToast() { const b = document.getElementById("toast-action"); if (!b) throw new Error("the toast has no action"); fire("toast-action", "click", {}); },
    /** What the page would download (without the BOM), as records without the header. */
    records(): string[][] { return P.Core.parseCsv(P.buildCsv(false), ",").slice(1).map((r: string[]) => [...r]); },
    text(id: string) { return String(document.getElementById(id).innerHTML || document.getElementById(id).textContent).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); },
  });
  return P;
}

let stamp = 1;
/** A dropped file. */
export function file(name: string, content: string | Uint8Array, type = ""): Any {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return {
    name, type, size: bytes.length, lastModified: stamp++,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => new TextDecoder().decode(bytes),
  };
}

/**
 * The Artifact database as `tools/statement-importer/dev/mock-claude.js` fakes it (documents by path, one snapshot per
 * commit to every listener of the document or its collection), shareable between two pages ("tabs"). `latency`: ms per
 * write; `fail(path, op)` may return an error code.
 */
export function mockDb(o: { latency?: number; fail?: (path: string, op: string) => string | undefined; loadDelay?: number } = {}): Any {
  const store = new Map<string, Any>();
  const listeners = new Set<Any>();
  const writes: string[] = [];
  const clone = (v: Any) => JSON.parse(JSON.stringify(v));
  const wait = (ms: number) => new Promise<void>((r) => (ms > 0 ? setTimeout(r, ms) : setImmediate(r)));
  const parent = (p: string) => p.slice(0, p.lastIndexOf("/"));
  const last = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const docSnap = (p: string) => { const d = store.get(p); return { id: last(p), exists: d !== undefined, data: () => (d === undefined ? undefined : clone(d)) }; };
  const colSnap = (p: string) => ({ docs: [...store.keys()].filter((k) => parent(k) === p).sort().map(docSnap) });
  const notify = (p: string) => setImmediate(() => listeners.forEach((l) => {
    if (l.type === "doc" && l.path === p) l.fn(docSnap(p));
    if (l.type === "col" && parent(p) === l.path) l.fn(colSnap(l.path));
  }));
  const commit = async (p: string, op: string, change: () => void) => {
    await wait(o.latency ?? 0);
    const code = o.fail?.(p, op);
    if (code) throw { code, message: "mock" };
    change();
    writes.push(`${op} ${p}`);
    notify(p);
  };
  const listen = (type: string, p: string, fn: Any) => {
    const l = { type, path: p, fn };
    listeners.add(l);
    setTimeout(() => fn(type === "doc" ? docSnap(p) : colSnap(p)), o.loadDelay ?? 0);
    return () => listeners.delete(l);
  };
  const doc = (p: string): Any => ({
    id: last(p), path: p,
    set: (d: Any) => commit(p, "set", () => store.set(p, clone(d))),
    update: (d: Any) => commit(p, "update", () => { if (!store.has(p)) throw { code: "invalid_argument", message: "update of a missing document" }; store.set(p, { ...store.get(p), ...clone(d) }); }),
    delete: () => commit(p, "delete", () => store.delete(p)),
    onSnapshot: (fn: Any) => listen("doc", p, fn),
    collection: (sub: string) => col(`${p}/${sub}`),
  });
  const col = (p: string): Any => ({ path: p, doc: (id: string) => doc(`${p}/${id}`), onSnapshot: (fn: Any) => listen("col", p, fn) });
  return { doc, collection: col, store, writes, base: "data/users/u1" };
}

/** pdf.js text items from lines of [x, text] cells, top to bottom. */
export function pdfPage(lines: [number, string][][]): Any[] {
  let y = 800;
  return lines.flatMap((cells) => { y -= 12; return cells.map(([x, str]) => ({ str, width: str.length * 4, height: 9, transform: [9, 0, 0, 9, x, y] })); });
}

// --- invented statements --------------------------------------------------------------------------------------------

const RO_MONTHS = ["ianuarie", "februarie", "martie", "aprilie", "mai", "iunie", "iulie", "august", "septembrie", "octombrie", "noiembrie", "decembrie"];
const roDate = (iso: string) => `${iso.slice(8)} ${RO_MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
/** An ING Romania export (Home'Bank CSV) of `holder`'s account, from `out` / `inn` / `card` rows. */
export const ing = (holder: string, ...rows: string[][]): string =>
  ["Titular cont: DL " + holder + ",,,,,,,", "Data,,,Detalii tranzactie,Debit,,Credit,Balanta", ...rows.flat()].join("\n");
export const out = (iso: string, amount: string, to: string, balance = "1.000,00") => [`${roDate(iso)},,,Transfer Home'Bank,"${amount}",,,"${balance}"`, `,,,Beneficiar:${to},,,,`];
export const inn = (iso: string, amount: string, from: string, balance = "1.000,00") => [`${roDate(iso)},,,Incasare,,,"${amount}","${balance}"`, `,,,Ordonator:${from},,,,`];
export const card = (iso: string, amount: string, at: string, balance = "1.000,00") => [`${roDate(iso)},,,Cumparare POS,"${amount}",,,"${balance}"`, `,,,Tranzactie la:${at},,,,`];

/** An ING Business export: rows of [book date, amount, type, counterparty, details, balance]. */
export const ingBusiness = (...rows: [string, string, string, string, string, string][]): string => [
  "Initial balance;End balance;account number;book date;amount;currency;transaction type;counterparty's name;counterparty's account;transaction details;balance after transaction",
  ...rows.map(([date, amount, type, who, details, balance]) => `;;RO00INGB0000000000000001;${date};${amount};RON;${type};${who};;${details};${balance}`),
].join("\n");

/**
 * A Wise CSV: rows of [dd-mm-yyyy, signed amount, currency, description, merchant, running balance]. The transaction's id is
 * made of its own figures: every file that has the payment prints the same id, and no other payment has it.
 */
export const wise = (...rows: [string, string, string, string, string, string][]): string => [
  "TransferWise ID,Date,Date Time,Amount,Currency,Description,Payment Reference,Running Balance,Merchant,Payee Name,Payer Name,Transaction Details Type",
  ...rows.map(([date, amount, currency, description, merchant, balance]) => `CARD-${(date + amount + balance).replace(/\D/g, "")},${date},x,${amount},${currency},${description},,${balance},${merchant},,,CARD`),
].join("\n");

/** One page of a Revolut account statement: a currency, its balance summary (opening, out, in, closing) and its lines. */
export function revolutPage(currency: string, summary: [string, string, string, string], lines: [number, string][][], entity = "Revolut Bank UAB"): Any[] {
  return pdfPage([
    [[40, `${currency} Statement`]], [[40, entity]], [[40, "Balance summary"]],
    [[40, "Account (Current Account)"], [200, summary[0]], [300, summary[1]], [400, summary[2]], [500, summary[3]]],
    [[40, "Account transactions from January 1, 2020 to December 31, 2026"]],
    [[40, "Date"], [120, "Description"], [360, "Money out"], [440, "Money in"], [520, "Balance"]],
    ...lines,
  ]);
}
/** Lines of a Revolut statement: money out and money in, with the balance after them. */
export const revOut = (date: string, what: string, amount: string, balance: string): [number, string][] => [[40, date], [120, what], [360, amount], [520, balance]];
export const revIn = (date: string, what: string, amount: string, balance: string): [number, string][] => [[40, date], [120, what], [440, amount], [520, balance]];

/** A tracker context file ("Wallets & categories (JSON)"). */
export const context = (wallets: string[], expense: string[] = [], income: string[] = []): string => JSON.stringify({
  app: "expenses-tracker", kind: "context", version: 1, exportedAt: "2026-12-24T00:00:00Z",
  wallets: wallets.map((w) => { const [name, currency] = w.split(" · "); return { name, currency, archived: false, group: "Main" }; }),
  categories: [...expense.map((name) => ({ name, kind: "expense", archived: false })), ...income.map((name) => ({ name, kind: "income", archived: false }))],
});
