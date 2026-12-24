/**
 * The currencies whose amounts do not have 2 decimals, by their number of decimals. A fixed table, not `Intl`: its
 * answer depends on the engine and its ICU version (HUF has 0 in Node 24.14 and Chrome but 2 in Node 24.13, Firefox and
 * Safari; RSD has 2 in Node 24.14, 0 in Chrome), while every stored amount is a count of these units, which the server
 * and the browser must read alike. The values are those of ICU 78, which every published Docker image has had. Changing
 * one takes a migration that rescales the amounts stored in that currency.
 */
export const OTHER_DECIMALS: readonly (readonly [decimals: number, currencies: readonly string[]])[] = [
  [
    0,
    (
      "AFN ALL BIF CLP COP DJF GNF HUF IDR IQD IRR ISK JPY KMF KPW KRW LAK LBP MGA MMK PKR PYG RWF SLL SOS SYP UGX " +
      "VND VUV XAF XOF XPF YER"
    ).split(" "),
  ],
  [3, "BHD JOD KWD LYD OMR TND".split(" ")],
];
const decimalsOf = new Map(OTHER_DECIMALS.flatMap(([decimals, codes]) => codes.map((code) => [code, decimals] as const)));

/**
 * The largest amount the app stores, in minor units (an entry's amount, a transfer's received amount, a budget, and
 * the absolute value of an initial balance): 10^13, e.g. €100,000,000,000.00 or ¥10,000,000,000,000. Far below
 * `Number.MAX_SAFE_INTEGER`, so formatting stays exact and sums of many amounts keep their precision. Every path
 * that writes an amount enforces it: `parseAmount`, the services (`assertPositiveAmount`, the initial balance check)
 * and the import formats; a repeating entry saved above it before the cap existed is paused instead of run
 * (`src/server/recurring.ts`).
 */
export const MAX_AMOUNT_MINOR = 10 ** 13;

/** Number of minor-unit digits of a currency (JPY 0, EUR 2, KWD 3). */
export function currencyDecimals(code: string): number {
  return decimalsOf.get(code.toUpperCase()) ?? 2;
}

/**
 * Parse a user-entered amount into integer minor units.
 *
 * Accepts `12`, `12.5`, `12,50`, `1 234.56`, `1,234.56`, `1.234,56`. When both `.` and `,` appear the
 * last one is the decimal separator; a lone `,` is always a decimal separator. Spaces (incl. NBSP)
 * and `'` are thousands separators. Returns `null` for junk, empty input, negatives (unless
 * `allowNegative`), more decimals than the currency allows, or a magnitude above `MAX_AMOUNT_MINOR`
 * (`amountTooLargeMessage` tells that case apart for the error message).
 */
export function parseAmount(
  input: string,
  currency: string,
  opts: { allowNegative?: boolean } = {},
): number | null {
  const d = splitDecimalInput(input);
  if (!d || (d.negative && !opts.allowNegative)) return null;
  const decimals = currencyDecimals(currency);
  if (d.frac.length > decimals) return null;

  const minor = Number(d.whole + d.frac.padEnd(decimals, "0"));
  if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT_MINOR) return null;
  if (minor === 0) return 0;
  return d.negative ? -minor : minor;
}

/**
 * When `parseAmount` refused `input` only because its magnitude is above `MAX_AMOUNT_MINOR`: "The largest amount is
 * €100,000,000,000.00." Null otherwise (callers then show their usual precision message).
 */
export function amountTooLargeMessage(input: string, currency: string): string | null {
  const d = splitDecimalInput(input);
  if (!d) return null;
  const decimals = currencyDecimals(currency);
  if (d.frac.length > decimals) return null;
  if (Number(d.whole + d.frac.padEnd(decimals, "0")) <= MAX_AMOUNT_MINOR) return null;
  return `The largest amount is ${formatMoney(MAX_AMOUNT_MINOR, currency)}.`;
}

/**
 * The digits of a user-entered decimal by `parseAmount`'s rules (spaces and `'` as grouping, the last of `.` / `,` as
 * the decimal separator when both appear, a lone `,` always decimal, a leading `-` / `−`): `{ negative, whole, frac }`,
 * or null for junk or empty input. No currency and no length check.
 */
export function splitDecimalInput(input: string): { negative: boolean; whole: string; frac: string } | null {
  if (typeof input !== "string") return null;
  let s = input.trim().replace(/[\s  ']/g, "");
  if (!s) return null;

  let negative = false;
  if (s.startsWith("-") || s.startsWith("−")) {
    negative = true;
    s = s.slice(1);
  }

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot !== -1 && lastComma !== -1) {
    const decimalSep = lastDot > lastComma ? "." : ",";
    const groupSep = decimalSep === "." ? "," : ".";
    const [intPart, ...rest] = s.split(decimalSep);
    if (rest.length !== 1) return null;
    const groupRe = new RegExp(`^\\d{1,3}(\\${groupSep}\\d{3})*$`);
    if (!groupRe.test(intPart)) return null;
    s = intPart.split(groupSep).join("") + "." + rest[0];
  } else if (lastComma !== -1) {
    s = s.replace(",", ".");
  }

  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  return { negative, whole: m[1], frac: m[2] ?? "" };
}

/**
 * Parse a plain signed decimal (`-24.5806912`, `+5`, `30`: dot as separator, no grouping) into integer minor units,
 * rounding extra decimals **half away from zero** with string/BigInt arithmetic (never floats):
 * `2.675` → 268, `-0.005` → 1 (negative), `-1500.4` JPY → 1500. Returns the magnitude plus the sign, and whether
 * a non-zero digit was dropped; `null` for anything else or a magnitude above `MAX_AMOUNT_MINOR`.
 * For importing other apps' exports; user input goes through `parseAmount`, which rejects extra decimals.
 */
export function parseDecimalRounded(
  input: string,
  currency: string,
): { minor: number; negative: boolean; rounded: boolean } | null {
  if (typeof input !== "string") return null;
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(input.trim());
  if (!m) return null;
  const [, sign, whole, frac = ""] = m;
  const decimals = currencyDecimals(currency);
  const kept = frac.slice(0, decimals).padEnd(decimals, "0");
  const dropped = frac.slice(decimals);
  let digits = BigInt(whole + kept);
  if (dropped !== "" && dropped[0] >= "5") digits += BigInt(1);
  if (digits > BigInt(MAX_AMOUNT_MINOR)) return null;
  return { minor: Number(digits), negative: sign === "-", rounded: /[1-9]/.test(dropped) };
}

/** Format integer minor units with the currency, e.g. `formatMoney(-1250, "EUR", { signed: true })` → "-€12.50". */
export function formatMoney(
  minor: number,
  currency: string,
  opts: { signed?: boolean } = {},
): string {
  const decimals = currencyDecimals(currency);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    signDisplay: opts.signed ? "exceptZero" : "auto",
  }).format(minor / 10 ** decimals + 0); // + 0 turns -0 into 0 ("€0.00", not "-€0.00")
}

/** Minor units → plain input value (no grouping, `.` decimal), e.g. 123450 EUR → "1234.50", -5 JPY → "-5". */
export function minorToInputValue(minor: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  const sign = minor < 0 ? "-" : "";
  const digits = Math.abs(minor).toString().padStart(decimals + 1, "0");
  if (decimals === 0) return sign + digits;
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}
