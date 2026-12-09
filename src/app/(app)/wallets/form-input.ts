import { z } from "zod";
import { isValidCurrency } from "@/lib/currencies";
import type { FormState } from "@/lib/form";
import { zodErrorState } from "@/lib/form";
import { isValidDate } from "@/lib/dates";
import { amountTooLargeMessage, currencyDecimals, parseAmount } from "@/lib/money";

// Pure form-data parsing for the wallet Server Actions (kept out of the "use server" file so it can be tested).

const MAX_NAME = 60;

const nameSchema = z
  .string({ error: "Enter a name." })
  .trim()
  .min(1, "Enter a name.")
  .max(MAX_NAME, `Keep the name to ${MAX_NAME} characters or fewer.`);

const createSchema = z.object({
  name: nameSchema,
  currency: z
    .string({ error: "Choose a currency." })
    .trim()
    .toUpperCase()
    .refine(isValidCurrency, "Choose a currency."),
  initialBalance: z.string().optional(),
});

const updateSchema = z.object({
  name: nameSchema,
  initialBalance: z.string().optional(),
});

/** The optional `groupId` field: missing or empty → undefined (the service default / unchanged), else a positive id. */
function parseGroupField(raw: FormDataEntryValue | null): { ok: true; groupId?: number } | { ok: false } {
  if (raw === null || (typeof raw === "string" && raw.trim() === "")) return { ok: true };
  if (typeof raw === "string" && /^[1-9]\d{0,14}$/.test(raw.trim())) return { ok: true, groupId: Number(raw.trim()) };
  return { ok: false };
}

const GROUP_ERROR = "Choose a group.";

type Parsed<T> = { ok: true; data: T } | { ok: false; state: FormState };

function amountHint(currency: string): string {
  const d = currencyDecimals(currency);
  return d === 0
    ? `Enter a whole amount in ${currency} (no decimals).`
    : `Enter a valid amount in ${currency} (up to ${d} decimal${d === 1 ? "" : "s"}).`;
}

/** The error for `raw`, refused by `parseAmount`: too large, or the currency's precision (`amountHint`). */
function amountProblem(raw: unknown, currency: string): string {
  return (typeof raw === "string" ? amountTooLargeMessage(raw, currency) : null) ?? amountHint(currency);
}

/** Empty → 0; otherwise `parseAmount` with negatives allowed. Null when invalid. */
function parseInitialBalance(raw: string | undefined, currency: string): number | null {
  if (raw === undefined || raw.trim() === "") return 0;
  return parseAmount(raw, currency, { allowNegative: true });
}

/**
 * The currency a create form posted. The form has two controls named `currency`: the pills of the common currencies
 * (a radio, posted only when one is checked) and, after them, the "type a code" text input (always posted, often
 * empty). The typed code wins when it is filled: the last non-empty value, trimmed and upper-cased; "" when none.
 * With JavaScript the form unchecks the pills while a code is typed, so only one value is posted; this rule is what
 * makes the no-JS form behave the same. Validation stays in the schema (`isValidCurrency`).
 */
export function chosenCurrency(posted: FormDataEntryValue[]): string {
  const filled = posted.filter((v): v is string => typeof v === "string" && v.trim() !== "");
  return (filled.at(-1) ?? "").trim().toUpperCase();
}

export function parseCreateWallet(
  formData: FormData,
  values: Record<string, string>,
): Parsed<{ name: string; currency: string; initialBalanceMinor: number; groupId?: number }> {
  // Check the balance whenever the currency is usable, so every field error shows at once.
  const rawCurrency = chosenCurrency(formData.getAll("currency"));
  values = { ...values, currency: rawCurrency };
  const parsed = createSchema.safeParse({ ...Object.fromEntries(formData), currency: rawCurrency });
  const currencyOk = isValidCurrency(rawCurrency);
  const rawBalance = formData.get("initialBalance");
  const initialBalanceMinor = currencyOk
    ? parseInitialBalance(typeof rawBalance === "string" ? rawBalance : undefined, rawCurrency)
    : 0;
  const group = parseGroupField(formData.get("groupId"));
  if (!parsed.success || initialBalanceMinor === null || !group.ok) {
    const state: FormState = parsed.success
      ? { message: "Please fix the highlighted fields.", fieldErrors: {}, values }
      : zodErrorState(parsed.error, values);
    if (initialBalanceMinor === null) state.fieldErrors = { ...state.fieldErrors, initialBalance: amountProblem(rawBalance, rawCurrency) };
    if (!group.ok) state.fieldErrors = { ...state.fieldErrors, groupId: GROUP_ERROR };
    return { ok: false, state };
  }
  return {
    ok: true,
    data: { name: parsed.data.name, currency: parsed.data.currency, initialBalanceMinor, groupId: group.groupId },
  };
}

export function parseUpdateWallet(
  formData: FormData,
  values: Record<string, string>,
  currency: string,
): Parsed<{ name: string; initialBalanceMinor: number; groupId?: number }> {
  const parsed = updateSchema.safeParse(Object.fromEntries(formData));
  const rawBalance = formData.get("initialBalance");
  const initialBalanceMinor = parseInitialBalance(typeof rawBalance === "string" ? rawBalance : undefined, currency);
  const group = parseGroupField(formData.get("groupId"));
  if (!parsed.success || initialBalanceMinor === null || !group.ok) {
    const state: FormState = parsed.success
      ? { message: "Please fix the highlighted fields.", fieldErrors: {}, values }
      : zodErrorState(parsed.error, values);
    if (initialBalanceMinor === null) state.fieldErrors = { ...state.fieldErrors, initialBalance: amountProblem(rawBalance, currency) };
    if (!group.ok) state.fieldErrors = { ...state.fieldErrors, groupId: GROUP_ERROR };
    return { ok: false, state };
  }
  return { ok: true, data: { name: parsed.data.name, initialBalanceMinor, groupId: group.groupId } };
}

/**
 * The "Reconcile balance" form: `actualBalance` (required, in the wallet's currency, may be negative) and `date`
 * (`YYYY-MM-DD`; the service also refuses a date after today). Every field error at once.
 */
export function parseReconcile(
  formData: FormData,
  values: Record<string, string>,
  currency: string,
): Parsed<{ actualBalanceMinor: number; date: string }> {
  const rawBalance = formData.get("actualBalance");
  const rawDate = formData.get("date");
  const balanceText = typeof rawBalance === "string" ? rawBalance.trim() : "";
  const date = typeof rawDate === "string" ? rawDate.trim() : "";
  const fieldErrors: Record<string, string> = {};
  const actualBalanceMinor = balanceText === "" ? null : parseAmount(balanceText, currency, { allowNegative: true });
  if (balanceText === "") fieldErrors.actualBalance = "Enter the wallet's actual balance.";
  else if (actualBalanceMinor === null) fieldErrors.actualBalance = amountProblem(balanceText, currency);
  if (!isValidDate(date)) fieldErrors.date = "Enter a valid date.";
  if (actualBalanceMinor === null || fieldErrors.date) {
    return { ok: false, state: { message: "Please fix the highlighted fields.", fieldErrors, values } };
  }
  return { ok: true, data: { actualBalanceMinor, date } };
}

/** Wallet id from a route segment or bound argument; null unless a positive safe integer. */
export function parseWalletId(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Group id from a bound argument; null unless a positive safe integer. */
export const parseGroupId = parseWalletId;

/** Raw `name` field of the group forms (the service normalises and validates it). */
export function groupNameField(formData: FormData): string {
  const v = formData.get("name");
  return typeof v === "string" ? v : "";
}

/**
 * The `color` field of the group forms: undefined when the form has none (keep the colour), "" for "None" (the
 * service reads it as no colour), else the raw value (the service checks it against the palette).
 */
export function groupColorField(formData: FormData): string | undefined {
  const v = formData.get("color");
  return typeof v === "string" ? v : undefined;
}

const walletIdsSchema = z.array(z.string().trim().regex(/^[1-9]\d{0,14}$/).transform(Number));

/**
 * The ticked `walletIds` checkboxes of the Groups card (every value posted under that name): the ids as numbers, or
 * null when one is not an id. An empty list is passed on (the service says to choose at least one).
 */
export function walletIdsField(formData: FormData): number[] | null {
  const parsed = walletIdsSchema.safeParse(formData.getAll("walletIds"));
  return parsed.success ? parsed.data : null;
}

/** The form's `values` with every ticked wallet id (comma-separated), so a failed post can tick them again. */
export function withWalletIds(values: Record<string, string>, formData: FormData): Record<string, string> {
  const ids = formData.getAll("walletIds").filter((v): v is string => typeof v === "string");
  const rest = { ...values };
  delete rest.walletIds;
  return ids.length > 0 ? { ...rest, walletIds: ids.join(",") } : rest;
}
