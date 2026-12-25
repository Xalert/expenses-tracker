import "server-only";
import type { CategoryKind } from "@/db/schema";
import { parseCsv, type CsvDelimiter, type CsvRecord } from "@/lib/csv";
import { isValidCurrency } from "@/lib/currencies";
import { IMPORT_MAX_ROWS } from "@/lib/constants";
import { isServiceError } from "@/lib/errors";
import type { GroupColor } from "@/lib/group-colors";
import type { Frequency } from "@/lib/recurrence";
import { currencyDecimals } from "@/lib/money";
import { dedupeTagNames, tagListProblem } from "@/lib/tags";
import { MAX_CATEGORY_NAME_LENGTH } from "../categories";
import { normalizeName } from "../_validate";

// The importer's format-agnostic parsed form, and the helpers the format parsers share. A format module turns a
// file into a `ParsedFile`; planning, duplicate detection and writing (src/server/import.ts) only see this.

/**
 * One thing wrong with the file: a CSV line number or a JSON path, plus a readable message. Blocks the import.
 * `file` names the file it came from when several files are imported together.
 */
export type ImportProblem = { file?: string; line?: number; path?: string; message: string };

/**
 * Something the user should know about the file that does not block the import (e.g. amounts that were rounded).
 * `code` is stable for tests and the UI; `count` is how many rows it concerns; `file` as for problems (absent for
 * notices about the whole selection).
 */
export type ImportNotice = { code: string; message: string; count?: number; file?: string };

/** What the importing request adds to the files: used by formats whose content depends on it (Spendee). */
export type ImportContext = {
  /**
   * The valid IANA time zone Spendee's UTC timestamps are dated in: the account's when set, else the browser's, else
   * "UTC".
   */
  timeZone: string;
  /** Where `timeZone` came from ("none": UTC, because the account has none and the browser sent none or a bad one). */
  timeZoneSource: "account" | "browser" | "none";
  /** True when the browser sent a time zone that is not a valid IANA zone (and the account has none), so UTC was used. */
  timeZoneFallback: boolean;
  /** Import transfer rows that have no partner as plain income / expense in a "Transfer" category. */
  unpairedTransfersAsEntries: boolean;
};

export type ImportFormatId = "backup" | "csv" | "spendee";

/** Where something came from: a CSV line or JSON path, plus the file (set when several files are imported). */
export type Loc = { line?: number; path?: string; file?: string; fileIndex?: number };

export type WalletSpec = {
  name: string;
  currency: string;
  initialBalanceMinor: number;
  archived: boolean;
  /** When an archived wallet was archived (ISO timestamp); absent → archived as of the import. */
  archivedAt?: string;
  /** The wallet group's name (normalized), when the file names one (backup `group`, CSV `group` column). */
  group?: string;
  /** Where the group was named (CSV), to report a second, different group for the same wallet. */
  groupLoc?: Loc;
  /**
   * Where the file describes the wallet itself (initial balance, archived state): a backup wallet, a CSV `wallet`
   * row. Absent when the file only uses the wallet in entries; such a wallet is created at 0 and active.
   */
  detailsLoc?: Loc;
  /** lower(name) + currency: how wallets are matched against the account. */
  key: string;
};
/** Backup only: a wallet group as the file describes it (in file order = display order). */
export type GroupSpec = { name: string; color: GroupColor | null; archived: boolean };
export type CategorySpec = {
  name: string;
  kind: CategoryKind;
  key: string;
  /** The file says the category is archived (backup flag, CSV category row): one the import creates is created archived. */
  archived?: boolean;
  /** When it was archived (ISO timestamp); absent → archived as of the import. */
  archivedAt?: string;
  /** CSV: the `category` row that describes it, to report a second one. */
  detailsLoc?: Loc;
  /** Backup: the category's colour (a `GROUP_COLORS` key); set on a category the import creates. */
  color?: GroupColor;
};
/**
 * Backup only: a monthly budget. `category`: index into `categories` (an expense category of the file), or null for
 * the overall budget.
 */
export type BudgetSpec = { category: number | null; currency: string; amountMinor: number; loc: Loc };
/** Backup only: one of the user's own exchange rates (validated; `rate` normalised as `parseRateInput` gives it). */
export type ManualRateSpec = { currency: string; base: string; effectiveDate: string; rate: string; loc: Loc };
export type EntrySpec = {
  kind: CategoryKind;
  wallet: number; // index into wallets
  category: number; // index into categories
  amountMinor: number;
  date: string;
  note: string | null;
  loc: Loc;
  /** Backup only: index into `ParsedFile.recurring` of the repeating entry that made it. */
  recurring?: number;
  /** The entry's tags: indexes into `ParsedFile.tags` (CSV `tags` cell, backup `tags`). Absent / empty: none. */
  tags?: number[];
};
/** A tag the file names (on an entry, or in a backup's `tags` list); matched ignoring case, created when missing. */
export type TagSpec = {
  name: string;
  /** Backup: listed in the file's `tags` (created even when no added entry uses it, so unused tags survive). */
  listed?: boolean;
};
/** Backup only: a repeating expense / income (validated; dates checked, `nextDate` null = ended). */
export type RecurringSpec = {
  kind: CategoryKind;
  wallet: number; // index into wallets
  category: number; // index into categories
  amountMinor: number;
  note: string | null;
  frequency: Frequency;
  interval: number;
  startDate: string;
  endDate: string | null;
  nextDate: string | null;
  paused: boolean;
  loc: Loc;
};
export type TransferSpec = {
  from: number;
  to: number;
  amountMinor: number;
  receivedAmountMinor: number;
  date: string;
  note: string | null;
  loc: Loc;
};

/**
 * Half of a transfer that a format could not pair on its own because the other half may be in another file
 * (Spendee writes each side in its own wallet's export). The format's `finalize` pairs them across the selection.
 */
export type TransferLeg = {
  direction: "out" | "in";
  wallet: number; // index into wallets
  currency: string;
  amountMinor: number;
  date: string;
  /** Milliseconds since the epoch (as written, when the source has no UTC offset), for pairing by time. */
  instant: number;
  /** What must be equal for two legs to pair (e.g. the note without labels). */
  matchKey: string;
  /** The note the resulting transfer or entry gets (the row's note with its labels). */
  note: string | null;
  /** The row's note without labels, and its labels ("" when none). */
  bareNote: string | null;
  labels: string;
  loc: Loc;
};

/**
 * A transfer row (Spendee) that has its own problem, already reported. It is never paired, but a row that would have
 * paired with it is not reported as unpaired as well: one mistake, one problem. Whatever the row got wrong is null.
 */
export type BrokenTransferRow = {
  direction: "out" | "in";
  /** `walletKey(name, currency)`, so it needs no remapping when files are merged. */
  walletKey: string | null;
  currency: string | null;
  amountMinor: number | null;
  instant: number | null;
  matchKey: string | null;
  loc: Loc;
};

export type ParsedFile = {
  format: ImportFormatId | null;
  /**
   * `by-position`: backup — the k-th file wallet with a given name + currency matches the k-th such wallet in the
   * account (by id), so two same-named wallets survive a round trip. `merge`: CSV — wallets are only identified
   * by name + currency, one file wallet per key, matched to an active wallet when there is one.
   */
  walletMatching: "by-position" | "merge";
  wallets: WalletSpec[];
  /** Backup only: the file's `groups` list (normalized, one per name ignoring case); absent in older backups. */
  groups?: GroupSpec[];
  categories: CategorySpec[];
  /** The tags the file names, one per spelling: the database says which are one tag (`missingTagNames`). */
  tags: TagSpec[];
  /** Backup only: the file's `manualRates` (absent in older backups); imported additively. */
  manualRates?: ManualRateSpec[];
  /** Backup only: the file's `recurring` list (absent in older backups); imported additively. */
  recurring?: RecurringSpec[];
  /** Backup only: the file's `budgets` (absent in older backups); imported additively. */
  budgets?: BudgetSpec[];
  entries: EntrySpec[];
  transfers: TransferSpec[];
  /** Unpaired transfer halves; a format's `finalize` turns them into `transfers` (or entries / problems). */
  transferLegs: TransferLeg[];
  /** Transfer rows with their own problem; `finalize` uses them to avoid a second "unpaired" problem. */
  brokenTransferRows: BrokenTransferRow[];
  problems: ImportProblem[];
  notices: ImportNotice[];
  /** Transfer rows left without a partner (whether reported as problems or imported as entries). */
  unpairedTransferRows: number;
  /** Data rows read (CSV) or transactions + transfers (backup); limits apply to the selection's total. */
  rowCount: number;
  /** Per-format counters summed across the files of a selection (e.g. `rounded:RON`), read by `finalize`. */
  tallies: Map<string, number>;
};

/** What a format module gets to look at when deciding whether a file is its own. */
export type ImportSource = {
  /** The file as uploaded (parsers that use `parseCsv` take this; it strips the BOM itself). */
  text: string;
  /** BOM stripped, leading whitespace trimmed. Never empty. */
  body: string;
  /** Header cells of the file read as CSV (trimmed, lower-cased); computed on first use. */
  csvHeader(): string[];
};

/** A file format the importer understands: one module per format, registered in src/server/import.ts. */
export type ImportFormat = {
  id: ImportFormatId;
  /** Shown in the preview, e.g. "Spendee export". */
  label: string;
  detect(source: ImportSource): boolean;
  parse(source: ImportSource, ctx: ImportContext): ParsedFile;
  /**
   * Optional: runs once on the whole selection (all files merged, wallet indexes shared) when at least one file
   * is in this format — e.g. to pair transfer legs that live in different files, and to add selection-wide notices.
   */
  finalize?(combined: ParsedFile, ctx: ImportContext): void;
};

export const walletKey = (name: string, currency: string) => `${name.toLowerCase()}\u0000${currency}`;
export const categoryKey = (kind: string, name: string) => `${kind}\u0000${name.toLowerCase()}`;

export function emptyParsed(format: ParsedFile["format"], problems: ImportProblem[] = []): ParsedFile {
  return {
    format,
    walletMatching: "merge",
    wallets: [],
    categories: [],
    tags: [],
    entries: [],
    transfers: [],
    transferLegs: [],
    brokenTransferRows: [],
    problems,
    notices: [],
    unpairedTransferRows: 0,
    rowCount: 0,
    tallies: new Map(),
  };
}

export function addTally(out: ParsedFile, key: string, n = 1): void {
  out.tallies.set(key, (out.tallies.get(key) ?? 0) + n);
}

/** Run a `_validate` helper and turn its ServiceError into a problem message. */
export function check<T>(fn: () => T, onError: (message: string) => void): T | undefined {
  try {
    return fn();
  } catch (err) {
    if (!isServiceError(err)) throw err;
    onError(err.message);
    return undefined;
  }
}

export const normalizeWalletName = (v: unknown) => normalizeName(v, "name");
export const normalizeCategoryName = (v: unknown) => normalizeName(v, "name", MAX_CATEGORY_NAME_LENGTH);

/**
 * An entry's tag names from a file (split, cleaned, repeats ignoring case dropped), or the problem with them (a name
 * over 40 characters, more than 10 tags). The same rules as the entry services.
 */
export function readTagNames(names: readonly string[]): { names: string[] } | { problem: string } {
  const list = dedupeTagNames(names);
  const problem = tagListProblem(list);
  return problem ? { problem } : { names: list };
}

export function amountHint(currency: string): string {
  const d = currencyDecimals(currency);
  return d === 0 ? `${currency} has no decimals` : `${currency} allows up to ${d} decimal${d === 1 ? "" : "s"}`;
}

export function fmtCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** A currency cell: trimmed, upper-cased, must be a supported ISO 4217 code. */
export function currencyCell(raw: string, column: string, problem: (c: string, m: string) => void): string | null {
  const code = raw.trim().toUpperCase();
  if (!code) {
    problem(column, "Required: a 3-letter currency code such as EUR.");
    return null;
  }
  if (!isValidCurrency(code)) {
    problem(column, `“${raw.trim()}” is not a supported ISO 4217 currency code.`);
    return null;
  }
  return code;
}

/**
 * For spreadsheet-like formats, where a wallet *is* its name + currency and a category its kind + name: one file
 * wallet / category per key, created on first use.
 */
export function specBuilder(out: ParsedFile) {
  // Seeded from what `out` already has, so it can also extend a merged selection.
  const walletByKey = new Map(out.wallets.map((w, i) => [w.key, i] as const));
  const categoryByKey = new Map(out.categories.map((c, i) => [c.key, i] as const));
  const tagByName = new Map(out.tags.map((t, i) => [t.name, i] as const));
  return {
    /** The index of the tag `name` (already normalised), added on first use. */
    tagFor(name: string): number {
      let idx = tagByName.get(name);
      if (idx === undefined) {
        idx = out.tags.length;
        tagByName.set(name, idx);
        out.tags.push({ name });
      }
      return idx;
    },
    walletFor(name: string, currency: string): number {
      const key = walletKey(name, currency);
      let idx = walletByKey.get(key);
      if (idx === undefined) {
        idx = out.wallets.length;
        walletByKey.set(key, idx);
        out.wallets.push({ name, currency, initialBalanceMinor: 0, archived: false, key });
      }
      return idx;
    },
    categoryFor(kind: CategoryKind, name: string): number {
      const key = categoryKey(kind, name);
      let idx = categoryByKey.get(key);
      if (idx === undefined) {
        idx = out.categories.length;
        categoryByKey.set(key, idx);
        out.categories.push({ name, kind, key });
      }
      return idx;
    },
  };
}

const DELIMITER_NAME = { ",": "comma", ";": "semicolon", "\t": "tab" } as const;

/**
 * Read a CSV file with a header row: quoting errors, an empty file, missing required columns, the row limit and rows
 * with more cells than the header become problems on `out` (and `null` is returned, except for quoting errors after the
 * header and rows that are too long: those are left out and the rest is returned, so their problems are reported too).
 * Otherwise returns the column positions (by lower-cased header name; the first occurrence wins), the number of cells in
 * the header (`width`), the separator and the data rows.
 */
export function readCsvTable<C extends string>(
  text: string,
  out: ParsedFile,
  columns: { required: readonly C[]; optional: readonly C[]; describe: (missing: C[]) => string },
): { col: Map<C, number>; width: number; delimiter: CsvDelimiter; rows: CsvRecord[] } | null {
  const { delimiter, records, errors } = parseCsv(text);
  // Quoting errors are problems, but the reader resyncs after each one, so the other rows are still checked (and
  // their problems reported in the same preview). A broken header, though, leaves nothing to read the rows with.
  for (const e of errors) out.problems.push({ line: e.line, message: e.message });
  if (errors.length && errors[0].line < (records[0]?.line ?? Infinity)) return null;
  const [header, ...rows] = records;
  if (!header) {
    out.problems.push({ message: "The file is empty." });
    return null;
  }
  const known = new Set<string>([...columns.required, ...columns.optional]);
  const col = new Map<C, number>();
  header.cells.forEach((cell, i) => {
    const name = cell.trim().toLowerCase() as C;
    if (known.has(name) && !col.has(name)) col.set(name, i);
  });
  const missing = columns.required.filter((c) => !col.has(c));
  if (missing.length) {
    out.problems.push({ line: header.line, message: columns.describe(missing) });
    return null;
  }
  out.rowCount = rows.length;
  if (rows.length > IMPORT_MAX_ROWS) {
    out.problems.push({
      message: `The file has ${fmtCount(rows.length)} rows; the limit is ${fmtCount(IMPORT_MAX_ROWS)} per import. Split it into smaller files.`,
    });
    return null;
  }
  // A separator in a cell without quotes (12,50 in a comma-separated file) makes one cell two and moves the rest over:
  // the amount would read as 12 and the category as 50. A blank last cell does not excuse such a row, it is where the
  // empty note was. A row with fewer cells is fine: spreadsheets leave out the separators after its last filled one.
  const fitting = rows.filter((r) => {
    if (r.cells.length <= header.cells.length) return true;
    out.problems.push({
      line: r.line,
      message:
        `This row has ${r.cells.length} cells and the header ${header.cells.length}, so its cells may be under the wrong columns. ` +
        `Put a cell that contains a ${DELIMITER_NAME[delimiter]} in double quotes${delimiter === "," ? ' ("12,50")' : ""}, or remove the extra cells.`,
    });
    return false;
  });
  return { col, width: header.cells.length, delimiter, rows: fitting };
}

/** Cell accessor for one row: an absent column or a short row reads as "". */
export function cellReader<C extends string>(col: Map<C, number>, cells: string[]) {
  return (c: C) => {
    const i = col.get(c);
    return i === undefined ? "" : (cells[i] ?? "");
  };
}
