// Pure helpers for /reports (the year view and the month view): the period in the URL, its links, the comparison
// wording and the compact amounts of the category table. No React, no DB, so they are unit-tested directly (and the
// period dropdown, a client component, builds its links with them).

import { MONTH_LABELS } from "./calendar";
import { FIRST_PERIOD_YEAR, addMonths, formatDate, formatMonth, isValidPeriodMonth } from "./dates";
import { currencyDecimals, formatMoney } from "./money";
import type { OverviewView } from "./overview";

/** The years /reports accepts: four digits, `FIRST_PERIOD_YEAR` (1901) or later (the view also reads the year before). */
export function isValidYear(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}$/.test(value) && value >= FIRST_PERIOD_YEAR;
}

/**
 * The year shown: a valid `?year=` up to the current one (`maxYear`, the user's today); a later year is clamped to it,
 * anything else is the current year.
 */
export function resolveReportYear(requested: unknown, maxYear: string): string {
  if (!isValidYear(requested)) return maxYear;
  return requested > maxYear ? maxYear : requested;
}

/** What /reports shows: one year (the default) or one month. */
export type ReportPeriod = { kind: "year"; year: string } | { kind: "month"; month: string };

/**
 * The period of /reports from its query: a valid `?month=YYYY-MM` (from `FIRST_PERIOD_MONTH` on) is the month view (a month after the current one,
 * from the user's `today`, is clamped to the current month) and wins over `?year=`; otherwise the year view of
 * `resolveReportYear(year)`.
 */
export function resolveReportPeriod(params: { month?: unknown; year?: unknown }, today: string): ReportPeriod {
  const maxMonth = today.slice(0, 7);
  if (isValidPeriodMonth(params.month)) {
    return { kind: "month", month: params.month > maxMonth ? maxMonth : params.month };
  }
  return { kind: "year", year: resolveReportYear(params.year, today.slice(0, 4)) };
}

/** The twelve `YYYY-MM` months of a year. */
export function yearMonths(year: string): string[] {
  return MONTH_LABELS.map((_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

/**
 * `/reports?year=…&currency=…&view=only`; the current year (`maxYear`) leaves `year` out, a null currency leaves it
 * out, the default view `all` leaves `view` out (the same shape as `overviewHref`).
 */
export function reportsHref(year: string, currency: string | null, maxYear: string, view: OverviewView = "all"): string {
  const params = new URLSearchParams();
  if (year !== maxYear) params.set("year", year);
  if (currency) params.set("currency", currency);
  if (view === "only") params.set("view", "only");
  const qs = params.toString();
  return qs ? `/reports?${qs}` : "/reports";
}

/**
 * `/reports?month=…&currency=…&view=only`, the month view: `month` is always present (without it the page is the year
 * view), a null currency and the default view `all` are left out.
 */
export function reportsMonthHref(month: string, currency: string | null, view: OverviewView = "all"): string {
  const params = new URLSearchParams({ month });
  if (currency) params.set("currency", currency);
  if (view === "only") params.set("view", "only");
  return `/reports?${params.toString()}`;
}

/**
 * The day the month's comparison runs to: `today` for the current month (the previous month then runs to the same
 * day of the month, clamped to its last day: 31 Mar → 28 Feb), null for a past month (whole months are compared).
 */
export function monthComparisonThrough(month: string, today: string): { current: string; previous: string } | null {
  if (month !== today.slice(0, 7)) return null;
  return { current: today, previous: addMonths(today, -1) };
}

/** "1 – 2 Dec" for a day of the month; just "1 Dec" on the 1st. */
export function monthPeriodLabel(through: string): string {
  const end = formatDate(through).replace(/ \d{4}$/, "");
  return Number(through.slice(8, 10)) === 1 ? end : `1 – ${end}`;
}

/**
 * How the month view names the month it is compared with: "October", or "December 2025" when it is in another year
 * than `month` (January against December).
 */
export function previousMonthLabel(previous: string, month: string): string {
  const full = formatMonth(previous);
  return previous.slice(0, 4) === month.slice(0, 4) ? full.replace(/ \d{4}$/, "") : full;
}

/**
 * The day the year's comparison runs to: `today` for the current year (the previous year then runs to the same date a
 * year earlier, 29 Feb → 28 Feb), null for a past year (whole years are compared).
 */
export function comparisonThrough(year: string, today: string): { current: string; previous: string } | null {
  if (year !== today.slice(0, 4)) return null;
  return { current: today, previous: addMonths(today, -12) };
}

/** "1 Jan – 25 Nov" for a date of the year, the year left out. */
export function periodLabel(through: string): string {
  const end = formatDate(through).replace(/ \d{4}$/, "");
  return end === "1 Jan" ? "1 Jan" : `1 Jan – ${end}`;
}

/**
 * Change from `previous` to `current` in whole percent, or null when there is nothing to compare with (previous 0).
 * Rounded half away from zero.
 */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  const p = ((current - previous) * 100) / Math.abs(previous); // × 100 first: 1145 vs 1000 is exactly 14.5
  return Math.sign(p) * Math.round(Math.abs(p));
}

/**
 * The line under a year or month total: "vs €9,100.00 in 2025 · +12%" (net: "vs +€900.00 in 2025", no percentage, a
 * change of a net amount reads badly), "nothing in 2025" when the previous figure is 0 ("nothing by 25 Nov 2025" when
 * only that part of the period was compared: there may be something later). `previousLabel` names the previous period
 * ("2025", "October"). `current` is the figure compared (through the same date for the current
 * period); when it differs from the shown `total` (entries dated after today) the line says so:
 * "€8,800.00 by 25 Nov vs …".
 */
export function comparisonSub(opts: {
  measure: "income" | "expense" | "net";
  total: number;
  current: number;
  previous: number;
  /** The previous period as the line names it: "2025" (year view), "October" (month view). */
  previousLabel: string;
  currency: string;
  /** The last day compared in each period (the current year or month), else null. */
  through: { current: string; previous: string } | null;
  /** The previous period had no income and no expense at all (the net then reads "nothing in 2025" too). */
  previousEmpty?: boolean;
}): string {
  const signed = opts.measure === "net";
  const money = (m: number) => formatMoney(m, opts.currency, { signed });
  const head =
    opts.through && opts.current !== opts.total
      ? `${money(opts.current)} by ${formatDate(opts.through.current).replace(/ \d{4}$/, "")} `
      : "";
  if (opts.previous === 0 && (opts.measure !== "net" || opts.previousEmpty)) {
    const when = opts.through ? `by ${formatDate(opts.through.previous)}` : `in ${opts.previousLabel}`;
    return `${head}${head ? "· " : ""}nothing ${when}`;
  }
  const pct = signed ? null : percentChange(opts.current, opts.previous);
  const pctText = pct === null ? "" : ` · ${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct)}%`;
  return `${head}vs ${money(opts.previous)} in ${opts.previousLabel}${pctText}`;
}

/**
 * A table cell's amount in whole units of the currency, grouped, no symbol ("1,235" for €1,234.56; "¥1,500"
 * → "1,500"). Rounded half away from zero; 0 stays "0". The table's caption names the currency, the cell's link label
 * has the exact amount.
 */
export function wholeUnits(minor: number, currency: string): string {
  const major = minor / 10 ** currencyDecimals(currency);
  const rounded = Math.sign(major) * Math.round(Math.abs(major));
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(rounded === 0 ? 0 : rounded);
}

/** A short money label for the chart ("€1.2K", "-€350", "¥15K"): en-US compact notation with the narrow symbol. */
export function compactMoney(minor: number, currency: string, opts: { signed?: boolean } = {}): string {
  const major = minor / 10 ** currencyDecimals(currency);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      notation: "compact",
      maximumFractionDigits: Math.abs(major) < 1000 ? 0 : 1,
      signDisplay: opts.signed ? "exceptZero" : "auto",
    }).format(major);
  } catch {
    return formatMoney(minor, currency, opts);
  }
}
