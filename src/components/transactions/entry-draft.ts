// A typed-in entry kept in sessionStorage while the person visits /categories from the entry form ("Manage
// categories"), restored (once) when the same form opens again in this browser tab. Storage can be missing or throw
// (private windows, blocked site data), so every access is guarded and the form works without it.

import { isFrequency } from "@/lib/recurrence";

export type EntryDraftKind = "expense" | "income" | "transfer";

/** The posted field names a draft keeps (the same names the form posts). */
export const DRAFT_FIELDS = [
  "amount",
  "receivedAmount",
  "walletId",
  "categoryId",
  "fromWalletId",
  "toWalletId",
  "date",
  "note",
  "tags",
  "frequency",
  "interval",
  "endDate",
] as const;

export type DraftField = (typeof DRAFT_FIELDS)[number];

export type EntryDraft = { kind: EntryDraftKind; values: Partial<Record<DraftField, string>> };

/** What belongs to one entry only: a save empties these fields for the next one ("Keep open for another"). */
export const ONE_ENTRY_FIELDS = ["amount", "receivedAmount", "note"] as const;

/** What each field takes (`maxLength` of the note and the tags). */
const MAX_LENGTH: Partial<Record<DraftField, number>> = { tags: 1000 };

/** A draft older than this is dropped rather than restored. */
export const DRAFT_MAX_AGE_MS = 60 * 60 * 1000;

const PREFIX = "entry-draft:";

/**
 * Validates a stored draft against what the form offers now: a kind it allows, wallets and a category (of the
 * draft's kind) that still exist, `YYYY-MM-DD` dates, string values only. Anything else is dropped field by field;
 * a draft without a usable kind, too old, of an entry that has changed since (`stored`), or from a form that was opened
 * for something else than this one (`asked`) is null.
 */
export function sanitizeDraft(
  raw: unknown,
  ctx: {
    kinds: readonly EntryDraftKind[];
    walletIds: number[];
    categories: { id: number; kind: string }[];
    now: number;
    /** Editing: the entry as it is stored now. A draft made on other values would put the older ones back. */
    stored?: string;
    /** What the form was opened for ("Income" on a wallet's page), if anything (see `EntryForm`). */
    asked?: string;
  },
): EntryDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { kind?: unknown; values?: unknown; savedAt?: unknown; stored?: unknown; asked?: unknown };
  if (r.stored !== ctx.stored || (ctx.asked !== undefined && r.asked !== ctx.asked)) return null;
  if (typeof r.kind !== "string" || !ctx.kinds.includes(r.kind as EntryDraftKind)) return null;
  if (typeof r.savedAt !== "number" || ctx.now - r.savedAt > DRAFT_MAX_AGE_MS || r.savedAt > ctx.now + 60_000) {
    return null;
  }
  const kind = r.kind as EntryDraftKind;
  const input = r.values && typeof r.values === "object" ? (r.values as Record<string, unknown>) : {};
  const values: EntryDraft["values"] = {};
  const wallet = (v: string) => ctx.walletIds.includes(Number(v));
  for (const field of DRAFT_FIELDS) {
    const v = input[field];
    if (typeof v !== "string" || v.length > (MAX_LENGTH[field] ?? 500)) continue;
    if ((field === "walletId" || field === "fromWalletId" || field === "toWalletId") && !wallet(v)) continue;
    if (field === "categoryId" && !ctx.categories.some((c) => String(c.id) === v && c.kind === kind)) continue;
    if ((field === "date" || field === "endDate") && !/^\d{4}-\d{2}-\d{2}$/.test(v)) continue;
    // "Never" is no choice to bring back: the "New" button of /recurring opens the form with a frequency of its own.
    if (field === "frequency" && !isFrequency(v)) continue;
    values[field] = v;
  }
  // An amount is in its wallet's currency: without the wallet (archived meanwhile) it would be one of another wallet's.
  const gone = (field: DraftField) => input[field] !== undefined && values[field] === undefined;
  if (gone("walletId") || gone("fromWalletId")) delete values.amount;
  if (gone("toWalletId")) delete values.receivedAmount;
  return { kind, values };
}

/** What `form` would post now of the fields a draft keeps. An emptied field counts: its old text must not come back. */
export function draftValues(form: HTMLFormElement): EntryDraft["values"] {
  const data = new FormData(form);
  const values: EntryDraft["values"] = {};
  for (const field of DRAFT_FIELDS) {
    const v = data.get(field);
    if (typeof v === "string") values[field] = v;
  }
  return values;
}

/**
 * Saves the form's current values under `key` (replacing an older draft), with the entry they were made on when one is
 * being edited (`stored`) and what the form was opened for (`asked`, see `sanitizeDraft`). Silently does nothing without
 * storage.
 */
export function saveEntryDraft(
  key: string,
  kind: EntryDraftKind,
  form: HTMLFormElement | null,
  now = Date.now(),
  stored?: string,
  asked?: string,
) {
  if (!form) return;
  storeDraft(key, { kind, values: draftValues(form), savedAt: now, stored, asked });
}

function storeDraft(key: string, draft: unknown) {
  try {
    window.sessionStorage.setItem(PREFIX + key, JSON.stringify(draft));
  } catch {
    // no storage: the draft is simply not kept
  }
}

/** The draft under `key` (raw, unvalidated: pass it to `sanitizeDraft`), or null. */
export function readEntryDraft(key: string): unknown {
  try {
    return JSON.parse(window.sessionStorage.getItem(PREFIX + key) ?? "null");
  } catch {
    return null;
  }
}

/** Reads the draft under `key` like `readEntryDraft`, and removes it. */
export function takeEntryDraft(key: string): unknown {
  const raw = readEntryDraft(key);
  try {
    window.sessionStorage.removeItem(PREFIX + key);
  } catch {
    // no storage: nothing to remove
  }
  return raw;
}

/**
 * The entry that was being saved while the draft under `key` was made has been saved: the draft goes, or the entry would
 * be offered once more. What was `typedSince` the save was sent belongs to the next one and stays.
 */
export function draftWasSaved(key: string, typedSince: ReadonlySet<string>) {
  const raw = takeEntryDraft(key) as { values?: Record<string, unknown> } | null;
  if (!raw?.values || !ONE_ENTRY_FIELDS.some((field) => typedSince.has(field))) return;
  for (const field of ONE_ENTRY_FIELDS) if (!typedSince.has(field)) delete raw.values[field];
  storeDraft(key, raw);
}
