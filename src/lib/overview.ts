// Pure helpers for the Overview page (`src/app/(app)/page.tsx`): URL state, the currency fallback and the
// wording of the insight cards. No React, no DB, so they are unit-tested directly.

import { MONTH_LABELS } from "./calendar";
import { isValidCurrency } from "./currencies";
import { addDays, formatDate, isValidMonth, monthRange } from "./dates";
import { RATES_BASE, rateGap, standInDate, tableFor, tableOn, type Conversion, type RateGap, type RateTable } from "./fx";
import { safeReturnTo } from "./return-to";

/** "October" for "2026-10". */
export function monthName(month: string): string {
  if (!isValidMonth(month)) return month;
  return new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)),
  );
}

/** "Oct" for "2026-10". */
export function monthShortName(month: string): string {
  return MONTH_LABELS[Number(month.slice(5, 7)) - 1] ?? month;
}

/** Number of days in a valid `YYYY-MM` month. */
export function monthLength(month: string): number {
  return Number(monthRange(month).to.slice(8));
}

/**
 * The currency the Overview shows. A `?currency=` that is a valid code of a wallet the user holds (archived ones
 * included) wins and is `explicit`; anything else — absent, malformed, or a currency the user has no wallet in — falls
 * back to `pickDefault()` (`pickDefaultCurrency` for the month). `null` means the user has no active wallet.
 */
export async function resolveOverviewCurrency(
  requested: unknown,
  held: readonly string[],
  pickDefault: () => Promise<string | null> | string | null,
): Promise<{ currency: string | null; explicit: boolean }> {
  if (typeof requested === "string" && isValidCurrency(requested) && held.includes(requested)) {
    return { currency: requested, explicit: true };
  }
  return { currency: await pickDefault(), explicit: false };
}

/**
 * What the Overview's Wallets card shows: `all` (default) — every active wallet, with the total converted into the
 * selected currency at today's rates; `only` — just the wallets in the selected currency, nothing converted.
 */
export type OverviewView = "all" | "only";

/** `?view=only` → `only`; anything else → `all`. */
export function resolveOverviewView(requested: unknown): OverviewView {
  return requested === "only" ? "only" : "all";
}

/**
 * `/?month=…&currency=…&view=only`; the current month (`maxMonth`) leaves `month` out, a null currency leaves it
 * out, the default view `all` leaves `view` out. `basePath` serves other month + currency pages (`/categories`).
 */
export function overviewHref(
  month: string,
  currency: string | null,
  maxMonth: string,
  basePath = "/",
  view: OverviewView = "all",
): string {
  const params = new URLSearchParams();
  if (month !== maxMonth) params.set("month", month);
  if (currency) params.set("currency", currency);
  if (view === "only") params.set("view", "only");
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export type InsightTone = "default" | "income" | "expense";

/** Tone of a signed amount: income when positive, expense when negative. */
export function toneOf(minor: number): InsightTone {
  return minor > 0 ? "income" : minor < 0 ? "expense" : "default";
}

/**
 * The "Pace vs <previous month>" card: `deltaMinor` = this month − the previous month through day N (negative = less
 * spent, shown in the income colour). `sub` says what it was compared with: "less spent than by 8 Oct" for the
 * current month; for a past month "less spent over the whole month" when day N covers the whole previous month, else
 * the previous month's last compared day ("…than by 30 Oct" for November against October).
 */
export function paceSummary(opts: {
  day: number;
  thisMonthMinor: number;
  previousMonthMinor: number;
  previousMonth: string;
  isCurrentMonth: boolean;
}): { deltaMinor: number; tone: InsightTone; sub: string } {
  const deltaMinor = opts.thisMonthMinor - opts.previousMonthMinor;
  const tone: InsightTone = deltaMinor < 0 ? "income" : deltaMinor > 0 ? "expense" : "default";
  const previousLength = monthLength(opts.previousMonth);
  const comparedDay = Math.min(opts.day, previousLength);
  const wholeMonth = !opts.isCurrentMonth && comparedDay === previousLength;
  const byDay = `by ${comparedDay} ${monthShortName(opts.previousMonth)}`;
  let sub: string;
  if (deltaMinor === 0) sub = wholeMonth ? "the same over the whole month" : `the same as ${byDay}`;
  else {
    const word = deltaMinor < 0 ? "less" : "more";
    sub = wholeMonth ? `${word} spent over the whole month` : `${word} spent than ${byDay}`;
  }
  return { deltaMinor, tone, sub };
}

/** "Today", "Yesterday", "6 Nov", or "6 Nov 2025" outside the current year — for the Latest list. */
export function shortDateLabel(date: string, today: string): string {
  if (date === today) return "Today";
  const t = new Date(`${today}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  if (date === t.toISOString().slice(0, 10)) return "Yesterday";
  const label = `${Number(date.slice(8, 10))} ${monthShortName(date.slice(0, 7))}`;
  return date.slice(0, 4) === today.slice(0, 4) ? label : `${label} ${date.slice(0, 4)}`;
}

export type RatesState = "loaded" | "no-target" | "unavailable" | "off";

/**
 * Why a converted view may lack rates: switched off, the provider's table not loaded (and nothing stored), or loaded
 * but without a rate for `currency` itself (`no-target`; `table` is the full table, the user's own rates included).
 */
export function ratesStateOf(
  ratesOn: boolean,
  provider: RateTable | null,
  table: RateTable | null,
  currency: string,
): RatesState {
  if (!ratesOn) return "off";
  if (!provider) return "unavailable";
  const t = table ?? provider;
  return currency === t.base || t.rates[currency] !== undefined ? "loaded" : "no-target";
}

/**
 * The lines under the Wallets card's total. `ratesDate` is the provider table's date when a rate was used (null when
 * no wallet was converted with one); `stale` says the provider could not be reached to update it; `manual` are the
 * currencies converted with the user's own rate; `missing` are the currencies left out of the total; `ratesState`
 * says why: rates switched off, not loaded, or loaded but without a rate for `currency` itself (`no-target`) or for
 * the `missing` ones.
 */
export function walletsTotalNotes(opts: {
  currency: string;
  missing: readonly string[];
  ratesDate: string | null;
  source: string;
  ratesState: RatesState;
  stale?: boolean;
  manual?: readonly string[];
}): string[] {
  const notes: string[] = [];
  if (opts.ratesDate) {
    notes.push(
      opts.stale
        ? `Exchange rates could not be updated: rates from ${formatDate(opts.ratesDate)} · ${opts.source}`
        : `Rates of ${formatDate(opts.ratesDate)} · ${opts.source}`,
    );
  }
  const manual = (opts.manual ?? []).filter((c) => !opts.missing.includes(c));
  if (manual.length > 0) notes.push(`${manual.join(", ")}: your own rate${manual.length > 1 ? "s" : ""}.`);
  if (opts.missing.length > 0) {
    const list = opts.missing.join(", ");
    const reason = {
      off: "Exchange rates are switched off",
      unavailable: "Exchange rates are not available now",
      "no-target": `No exchange rate for ${opts.currency}`,
      loaded: `No exchange rate for ${list}`,
    }[opts.ratesState];
    notes.push(`${reason}. Not included: wallets in ${list}.`);
  }
  return notes;
}

/**
 * The `missing` currencies that do convert on some of the days up to `lastDate`: only their entries on the days of the
 * gap were left out. Typically an own rate that starts inside the month shown or the period it is compared with, a
 * currency that the provider stopped quoting, or an outage before the first stored day. Grouped by what the note says.
 */
function partlyLeftOut(
  currency: string,
  missing: readonly string[],
  conv: Conversion,
  lastDate: string,
): (RateGap & { leftOut: string[] })[] {
  const groups = new Map<string, RateGap & { leftOut: string[] }>();
  for (const c of missing) {
    const gap = rateGap(conv, c, currency, lastDate);
    if (!gap) continue;
    const key = `${gap.outage ? "outage" : gap.code} ${gap.from} ${gap.until}`;
    const group = groups.get(key);
    if (group) group.leftOut.push(c);
    else groups.set(key, { ...gap, leftOut: [c] });
  }
  return [...groups.values()];
}

/** "No exchange rate for KWD before 24 Dec 2026. Not included: KWD entries before that day." */
function gapNote({ code, from, until, outage, leftOut }: RateGap & { leftOut: string[] }): string {
  const entries = `Not included: ${leftOut.join(", ")} entries`;
  if (outage && until) return `Exchange rates before ${formatDate(until)} are not available now. ${entries} before that day.`;
  if (from && until) {
    return `No exchange rate for ${code} from ${formatDate(from)} to ${formatDate(addDays(until, -1))}. ${entries} of those days.`;
  }
  if (from) return `No exchange rate for ${code} from ${formatDate(from)} on. ${entries} from that day on.`;
  return `No exchange rate for ${code} before ${formatDate(until!)}. ${entries} before that day.`;
}

/**
 * The lines under a converted month figure (Overview heading, /transactions day strip, /categories) or year figure
 * (/reports). The figures cover `firstDate` to `lastDate` (the period's end, today for the current one); `held` are
 * the currencies in view. Says what the figures were converted with ("· <source>", the user's own rates), that the
 * provider could not be reached ("rates from <date>": the stored day that stands in for later ones), and what was
 * left out: a currency without a rate, or only its entries on the days it had none.
 */
export function monthConversionNotes(opts: {
  currency: string;
  conv: Conversion;
  firstDate: string;
  lastDate: string;
  held: readonly string[];
  missing: readonly string[];
  ratesOn: boolean;
  source: string;
}): string[] {
  const provider = tableOn(opts.conv.rates, opts.lastDate);
  const table = tableFor(opts.conv, opts.lastDate);
  const manual = Object.keys(table?.manual ?? {})
    .filter((c) => opts.held.includes(c))
    .sort();
  const notes: string[] = [];
  if (provider) notes.push(`All wallets, converted at each day's rate · ${opts.source}`);
  else if (manual.length > 0) notes.push("All wallets, converted at your own rates");
  const standIn = standInDate(opts.conv.rates, opts.firstDate, opts.lastDate);
  if (standIn) notes.push(`Exchange rates could not be updated: rates from ${formatDate(standIn)} stand in for later days.`);
  const partly = partlyLeftOut(opts.currency, opts.missing, opts.conv, opts.lastDate);
  notes.push(...partly.map(gapNote));
  notes.push(
    ...walletsTotalNotes({
      currency: opts.currency,
      missing: opts.missing.filter((c) => !partly.some((g) => g.leftOut.includes(c))),
      ratesDate: null,
      source: opts.source,
      ratesState: ratesStateOf(opts.ratesOn, provider, table, opts.currency),
      manual: provider ? manual : [],
    }),
  );
  return notes;
}

/**
 * The currencies to offer a rate for on /rates when `missing` were left out of a view in `currency` that ends on
 * `date`: whichever of the two had no rate (`rateGap`; `currency` itself when it has none at all, every other one is
 * then missing because of it). None for what only an outage left out, and never the provider's base.
 */
export function ratesNeeded(currency: string, missing: readonly string[], conv: Conversion | null, date: string): string[] {
  const table = tableFor(conv, date);
  const targetKnown = currency === RATES_BASE || (table !== null && (table.base === currency || table.rates[currency] !== undefined));
  const need = new Set<string>();
  for (const c of missing) {
    const gap = conv && rateGap(conv, c, currency, date);
    if (!gap?.outage) need.add(gap?.code ?? (targetKnown && c !== RATES_BASE ? c : currency));
  }
  need.delete(RATES_BASE);
  return [...need];
}

/**
 * `/rates`, coming back to `returnTo` (a same-site path; anything else is dropped). `need`: the currencies the link
 * offers a rate for (`ratesNeeded`); the page then lists them even when the provider quotes them today.
 */
export function ratesHref(returnTo?: string, need: readonly string[] = []): string {
  const safe = safeReturnTo(returnTo, "");
  const params = new URLSearchParams();
  if (safe) params.set("returnTo", safe);
  if (need.length > 0) params.set("currency", need.join(","));
  const qs = params.toString();
  return qs ? `/rates?${qs}` : "/rates";
}
