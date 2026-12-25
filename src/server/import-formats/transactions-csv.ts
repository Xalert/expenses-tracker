import "server-only";
import type { CategoryKind } from "@/db/schema";
import { unescapeFormula, type CsvRecord } from "@/lib/csv";
import { isValidCurrency } from "@/lib/currencies";
import { isValidDate } from "@/lib/dates";
import { amountTooLargeMessage, currencyDecimals, formatMoney, parseAmount, splitDecimalInput } from "@/lib/money";
import { splitTagInput } from "@/lib/tags";
import { normalizeName, normalizeNote } from "../_validate";
import { MAX_GROUP_NAME_LENGTH } from "../wallet-groups";
import {
  amountHint,
  cellReader,
  check,
  currencyCell,
  emptyParsed,
  normalizeCategoryName,
  normalizeWalletName,
  readCsvTable,
  readTagNames,
  specBuilder,
  walletKey,
  type ImportFormat,
  type ParsedFile,
} from "./shared";

/** The app's own transactions CSV. The fallback: any file no other format claims is read as this. */
export const transactionsCsvFormat: ImportFormat = {
  id: "csv",
  label: "Transactions (CSV)",
  detect: () => true,
  parse: ({ text }) => parseTransactionsCsv(text),
};

const REQUIRED_COLUMNS = ["date", "type", "wallet", "currency", "amount"] as const;
const OPTIONAL_COLUMNS = ["category", "note", "to_wallet", "to_currency", "to_amount", "group", "archived", "kind", "tags"] as const;
/** Cells an `expense` or `income` row must leave empty (only a transfer has a receiving wallet). */
const NOT_ON_ENTRY_ROWS = ["to_wallet", "to_currency", "to_amount"] as const;
/** Cells a `wallet` row must leave empty (it describes a wallet, not money moving). */
const NOT_ON_WALLET_ROWS = ["category", "note", "to_wallet", "to_currency", "to_amount", "tags"] as const;
/** Cells a `category` row must leave empty (it describes a category). */
const NOT_ON_CATEGORY_ROWS = ["wallet", "currency", "amount", "note", "to_wallet", "to_currency", "to_amount", "group", "tags"] as const;
type Column = (typeof REQUIRED_COLUMNS)[number] | (typeof OPTIONAL_COLUMNS)[number];

/** `YYYY-MM-DD` or `DD.MM.YYYY` (what European spreadsheets write back) → ISO, else null. */
export function parseImportDate(value: string): string | null {
  const v = value.trim();
  if (isValidDate(v)) return v;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isValidDate(iso) ? iso : null;
}

const signs = new Map<string, string>();
/** The sign the app itself writes for `currency` (€, lei, kr, zł, or the code where it has none), in lower case. */
function signOf(currency: string): string {
  if (!signs.has(currency)) signs.set(currency, formatMoney(0, currency).replace(/[\d.\s]/g, "").toLowerCase());
  return signs.get(currency)!;
}

/**
 * The message for an amount that a comma without quotes cut in two (12,50 in a comma-separated file: 12, and 50 in the
 * next cell), or null. Every cell after it has moved one column over, but where the header has a column to spare the row
 * is no longer than it, and 50 would be the category. The app's own files write an amount with its currency's decimals,
 * so a whole one before a number is suspicious; in a currency without decimals it is not, and only a thousands group in
 * a row shorter than the header is (`short`; the app's own rows are not).
 */
function cutAmount(amount: string, next: string, currency: string, short: boolean): string | null {
  const first = splitDecimalInput(amount);
  if (!first || first.frac) return null;
  // Decimals only after a full group of three: 1,234.50 is one amount, 12,14.30 is 12 and a note. The currency may follow,
  // as its code or as a sign: 12,50 EUR, 12,50 €, 12,50 lei.
  const [, second = "", unit = ""] = /^([\d.]+)\s*(\D*)$/.exec(next) ?? [];
  const decimals = currencyDecimals(currency);
  if (!(decimals > 0 ? /^(\d{1,3}|\d{3}\.\d+)$/ : /^\d{3}$/).test(second) || (decimals === 0 && !short)) return null;
  if (unit && !/^\p{Sc}$/u.test(unit) && unit.toUpperCase() !== currency) {
    if (!isValidCurrency(currency) || unit.toLowerCase() !== signOf(currency)) return null;
  }
  const whole = `${first.negative ? "-" : ""}${first.whole}`;
  return (
    `“${amount}” is followed by “${next}” in the next column, like ${amount},${second} without quotes. ` +
    (decimals > 0
      ? `Put such an amount in double quotes ("${amount},${second}"), or write a whole one with its decimals (${whole}.${"0".repeat(decimals)}).`
      : `Write such an amount without the comma (${whole}${second}); if it is ${whole}, give the row as many cells as the header has.`)
  );
}

function parseTransactionsCsv(fileText: string): ParsedFile {
  const out = emptyParsed("csv");
  const table = readCsvTable<Column>(fileText, out, {
    required: REQUIRED_COLUMNS,
    optional: OPTIONAL_COLUMNS,
    describe: (missing) =>
      `Missing column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}. The first line must be a header with ` +
      `${REQUIRED_COLUMNS.join(", ")} (and optionally ${OPTIONAL_COLUMNS.join(", ")}).`,
  });
  if (!table) return out;
  const { walletFor, categoryFor, tagFor } = specBuilder(out);
  /** The amounts with the column after each, where that is one the import reads: the rest of a cut amount is in it. */
  const besideAmounts = (["amount", "to_amount"] as const).flatMap((column) => {
    const next = [...table.col].find(([, i]) => i - 1 === table.col.get(column))?.[0];
    return next ? [{ column, next }] : [];
  });
  /** Whether a comma without quotes cut an amount of this row in two: its column, and the message for it. */
  const findCut = (type: string, { cells, quoted }: CsvRecord, get: (c: Column) => string) => {
    if (table.delimiter !== ",") return null;
    for (const { column, next } of besideAmounts) {
      // Only a transfer has an amount received, and its two amounts may stand side by side.
      if (type === "transfer" ? next === "to_amount" || next === "amount" : column === "to_amount") continue;
      // What somebody put in quotes is a cell of its own.
      if ([column, next].some((c) => quoted?.includes(table.col.get(c)!))) continue;
      const currency = (column === "to_amount" && get("to_currency").trim()) || get("currency").trim();
      const message = cutAmount(get(column).trim(), get(next).trim(), currency.toUpperCase(), cells.length < table.width);
      if (message) return { column, message };
    }
    return null;
  };
  const walletLabel = (i: number) => `“${out.wallets[i].name}” (${out.wallets[i].currency})`;

  /** The `group` cell names the group of the row's wallet (used when the import creates it); one group per wallet. */
  const setGroup = (wallet: number, group: string | undefined, line: number) => {
    if (group === undefined) return;
    const w = out.wallets[wallet];
    if (w.group === undefined) {
      w.group = group;
      w.groupLoc = { line };
    } else if (w.group.toLowerCase() !== group.toLowerCase()) {
      out.problems.push({
        line,
        message:
          `group: Wallet ${walletLabel(wallet)} is put in group “${w.group}” on line ${w.groupLoc?.line}; ` +
          "a wallet can only be in one group.",
      });
    }
  };

  /** The `archived` cell of a wallet / category row: a date, or empty (active). Reports a bad date. */
  const archivedCell = (raw: string, what: string, problem: (c: string, m: string) => void): string | null => {
    const v = raw.trim();
    if (!v) return null;
    const date = parseImportDate(v);
    if (!date) {
      problem("archived", `“${v}” is not a valid date. Use YYYY-MM-DD (2026-03-31) or DD.MM.YYYY, or leave it empty for an active ${what}.`);
    }
    return date;
  };

  for (const row of table.rows) {
    const { line, cells } = row;
    const problemsBefore = out.problems.length;
    const problem = (column: string, message: string) => out.problems.push({ line, message: `${column}: ${message}` });
    const get = cellReader(table.col, cells);
    const textCell = (c: Column) => unescapeFormula(get(c));
    const rawType = get("type").trim().toLowerCase();

    if (rawType === "category") {
      // A category row: the category's kind and archived date. Only used when the import creates the category; the
      // `date` cell is ignored.
      const name = check(() => normalizeCategoryName(textCell("category")), (m) => problem("category", m === "Enter a name." ? "Required: the category's name." : m));
      const rawKind = get("kind").trim().toLowerCase();
      const kind = rawKind === "expense" || rawKind === "income" ? rawKind : null;
      if (!kind) {
        problem("kind", rawKind ? `“${get("kind").trim()}” is not a kind. Use expense or income.` : "Required on a category row: expense or income.");
      }
      const archivedOn = archivedCell(get("archived"), "category", problem);
      const filled = NOT_ON_CATEGORY_ROWS.filter((c) => get(c).trim() !== "");
      if (filled.length) problem(filled[0], `A category row only describes a category; leave ${filled.join(", ")} empty.`);
      if (out.problems.length > problemsBefore) continue;
      const idx = categoryFor(kind!, name!);
      const c = out.categories[idx];
      if (c.detailsLoc) {
        problem("category", `Category “${c.name}” (${c.kind}) is already described on line ${c.detailsLoc.line}.`);
        continue;
      }
      c.archived = archivedOn !== null;
      if (archivedOn) c.archivedAt = `${archivedOn}T00:00:00.000Z`;
      c.detailsLoc = { line };
      continue;
    }
    const cut = findCut(rawType, row, get);
    if (cut) {
      problem(cut.column, cut.message);
      continue; // the only problem reported for it: its other cells are under the wrong columns
    }
    if (get("kind").trim()) problem("kind", "Only category rows (type category) have a kind.");

    const rawGroup = textCell("group").trim();
    const group = rawGroup
      ? check(() => normalizeName(rawGroup, "group", MAX_GROUP_NAME_LENGTH), (m) => problem("group", m))
      : undefined;

    if (rawType === "wallet") {
      // A wallet row: the wallet's initial balance (`amount`, may be negative or empty = 0), group and archived date.
      // Only used when the import creates the wallet; the `date` cell is ignored.
      const walletName = check(() => normalizeWalletName(textCell("wallet")), (m) => problem("wallet", m));
      const currency = currencyCell(get("currency"), "currency", problem);
      let initial: number | null = 0;
      const rawAmount = get("amount").trim();
      if (rawAmount && currency) {
        initial = parseAmount(rawAmount, currency, { allowNegative: true });
        if (initial === null) {
          const tooLarge = amountTooLargeMessage(rawAmount, currency);
          problem("amount", tooLarge ? `“${rawAmount}”: ${tooLarge}` : `“${rawAmount}” is not a valid ${currency} initial balance (${amountHint(currency)}).`);
        }
      }
      const archivedOn = archivedCell(get("archived"), "wallet", problem);
      const filled = NOT_ON_WALLET_ROWS.filter((c) => get(c).trim() !== "");
      if (filled.length) {
        problem(filled[0], `A wallet row only describes a wallet; leave ${filled.join(", ")} empty.`);
      }
      if (out.problems.length > problemsBefore) continue;
      const idx = walletFor(walletName!, currency!);
      const w = out.wallets[idx];
      if (w.detailsLoc) {
        problem("wallet", `Wallet ${walletLabel(idx)} is already described on line ${w.detailsLoc.line}.`);
        continue;
      }
      w.initialBalanceMinor = initial!;
      w.archived = archivedOn !== null;
      if (archivedOn) w.archivedAt = `${archivedOn}T00:00:00.000Z`;
      w.detailsLoc = { line };
      setGroup(idx, group, line);
      continue;
    }
    if (get("archived").trim()) {
      problem("archived", "Only wallet and category rows (type wallet or category) can carry an archived date.");
    }

    const rawDate = get("date").trim();
    const date = parseImportDate(rawDate);
    if (!date) {
      problem(
        "date",
        rawDate
          ? `“${rawDate}” is not a valid date. Use YYYY-MM-DD (2026-03-31) or DD.MM.YYYY (31.03.2026).`
          : "Required. Use YYYY-MM-DD (2026-03-31) or DD.MM.YYYY (31.03.2026).",
      );
    }

    const type = rawType === "expense" || rawType === "income" || rawType === "transfer" ? rawType : null;
    if (!type) {
      problem(
        "type",
        rawType
          ? `“${get("type").trim()}” is not a type. Use expense, income, transfer, wallet or category.`
          : "Required: expense, income, transfer, wallet or category.",
      );
    }

    const walletName = check(() => normalizeWalletName(textCell("wallet")), (m) => problem("wallet", m));
    const currency = currencyCell(get("currency"), "currency", problem);
    const amount = amountCell(get("amount"), currency, "amount", problem);
    const note = check(() => normalizeNote(textCell("note")), (m) => problem("note", m));

    if (type === "transfer") {
      if (textCell("category").trim()) problem("category", "Transfers have no category; leave it empty.");
      if (textCell("tags").trim()) problem("tags", "Transfers cannot have tags; leave it empty.");
      const toName = check(
        () => normalizeWalletName(textCell("to_wallet")),
        (m) => problem("to_wallet", m === "Enter a name." ? "Required for a transfer: the receiving wallet." : m),
      );
      const rawToCurrency = get("to_currency").trim();
      const toCurrency = rawToCurrency ? currencyCell(rawToCurrency, "to_currency", problem) : currency;
      let received: number | null = null;
      const rawTo = get("to_amount").trim();
      if (currency && toCurrency && currency === toCurrency) {
        if (rawTo) {
          received = amountCell(rawTo, toCurrency, "to_amount", problem);
          if (received !== null && amount !== null && received !== amount) {
            problem("to_amount", `Both wallets use ${currency}, so the amount received must equal the amount sent.`);
          }
        }
        received = amount;
      } else if (toCurrency) {
        if (!rawTo) problem("to_amount", `Required: the wallets use different currencies (${currency ?? "?"} → ${toCurrency}).`);
        else received = amountCell(rawTo, toCurrency, "to_amount", problem);
      }
      if (
        walletName !== undefined &&
        toName !== undefined &&
        currency &&
        toCurrency &&
        walletKey(walletName, currency) === walletKey(toName, toCurrency)
      ) {
        // In a CSV a wallet is its name + currency, so this is also what the export of a transfer between two
        // same-named wallets of one currency reads as (a known gap of the format; the backup carries it).
        problem(
          "to_wallet",
          "A transfer needs two different wallets. Two wallets with the same name and currency cannot be told apart in a CSV: use the JSON backup to move such an account.",
        );
      }
      if (out.problems.length > problemsBefore) continue;
      const from = walletFor(walletName!, currency!);
      setGroup(from, group, line);
      out.transfers.push({
        from,
        to: walletFor(toName!, toCurrency!),
        amountMinor: amount!,
        receivedAmountMinor: received!,
        date: date!,
        note: note!,
        loc: { line },
      });
      continue;
    }

    // Not ignored: such a row is a transfer with the wrong type, or its cells moved over (a comma without quotes in a
    // name, say, in a row that is still shorter than the header).
    const filled = type ? NOT_ON_ENTRY_ROWS.filter((c) => get(c).trim() !== "") : [];
    if (filled.length) problem(filled[0], `Only a transfer has a receiving wallet; leave ${filled.join(", ")} empty.`);

    // Tags: names separated by commas inside the cell (the formula guard applies to the cell as a whole).
    const tagCell = readTagNames(splitTagInput(textCell("tags")));
    if ("problem" in tagCell) problem("tags", tagCell.problem);

    let categoryName: string | undefined;
    if (type) {
      categoryName = check(
        () => normalizeCategoryName(textCell("category")),
        (m) => problem("category", m === "Enter a name." ? `Required for ${type === "expense" ? "an expense" : "an income"}.` : m),
      );
    }
    if (out.problems.length > problemsBefore) continue;
    const wallet = walletFor(walletName!, currency!);
    setGroup(wallet, group, line);
    out.entries.push({
      kind: type as CategoryKind,
      wallet,
      category: categoryFor(type as CategoryKind, categoryName!),
      amountMinor: amount!,
      date: date!,
      note: note!,
      loc: { line },
      ...("names" in tagCell && tagCell.names.length > 0 ? { tags: tagCell.names.map(tagFor) } : {}),
    });
  }
  return out;
}

function amountCell(
  raw: string,
  currency: string | null,
  column: string,
  problem: (c: string, m: string) => void,
): number | null {
  const v = raw.trim();
  if (!v) {
    problem(column, "Required.");
    return null;
  }
  if (v.startsWith("-") || v.startsWith("−")) {
    problem(column, `“${v}”: amounts are positive; the type says which way the money goes.`);
    return null;
  }
  if (!currency) return null; // the currency problem is already reported
  const minor = parseAmount(v, currency);
  if (minor === null) {
    const tooLarge = amountTooLargeMessage(v, currency);
    problem(column, tooLarge ? `“${v}”: ${tooLarge}` : `“${v}” is not a valid ${currency} amount (${amountHint(currency)}).`);
    return null;
  }
  if (minor === 0) {
    problem(column, "Must be greater than zero.");
    return null;
  }
  return minor;
}
