import "server-only";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { categories, transactions, wallets } from "@/db/schema";
import { compareCategoryNames } from "@/lib/category-order";
import { isValidCurrency } from "@/lib/currencies";
import { isValidDate, isValidPeriodMonth, monthRange, shiftMonth } from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { isGroupColor, type GroupColor } from "@/lib/group-colors";
import { comparisonThrough, isValidYear, monthComparisonThrough, yearMonths } from "@/lib/reports";
import { assertId } from "./_validate";
import { converter, currencyConditions, type ConvertOption, type Narrow } from "./insights";

// The year view and the month view of /reports. The same rules as the month services in insights.ts: expenses and income only
// (transfers never count), every wallet of `currency` — archived wallets and categories included, it is history —
// narrowed to a wallet group by `groupId`; with `convert` ("All in <currency>") every currency, each day's sums
// converted at that day's rate (`converter`), a currency without a rate left out and listed in `missingCurrencies`.
//
// One query per report: sums per date, kind, currency and category (and wallet group, for the month) over the previous
// period and the shown one (the comparison needs both), then everything is added up in JS. Nothing is queried per
// month or per category. Converted, the totals and months add sums per date, kind and currency (as the Overview does)
// and the category and group rows their own sums, so a row total may differ from the sum of the rows by a minor unit.

export type YearTotals = { incomeMinor: number; expenseMinor: number; netMinor: number };

export type ReportMonth = YearTotals & { month: string };

export type ReportCategoryRow = {
  categoryId: number;
  name: string;
  archived: boolean;
  /** Twelve amounts, January first. */
  months: number[];
  totalMinor: number;
};

export type YearReport = {
  year: string;
  /** The whole year: every entry dated in it (future-dated ones included, like the Overview's month figures). */
  totals: YearTotals;
  /** Twelve months, January first. */
  months: ReportMonth[];
  /**
   * The year against the previous one. For the current year both run to the same date (`through`: today and the same
   * day a year earlier), so `current` can differ from `totals` by entries dated after today; for a past year
   * `through` is null and `current` equals `totals`.
   */
  comparison: { previousYear: string; through: { current: string; previous: string } | null; current: YearTotals; previous: YearTotals };
  /** Categories with an amount in the year, largest total first (then the category name rule, then id). */
  expenseCategories: ReportCategoryRow[];
  incomeCategories: ReportCategoryRow[];
  /** With `convert` only: currencies (sorted) left out because they have no rate. */
  missingCurrencies?: string[];
};

const zero = (): YearTotals => ({ incomeMinor: 0, expenseMinor: 0, netMinor: 0 });

function add(t: YearTotals, kind: "expense" | "income", amount: number) {
  if (kind === "expense") t.expenseMinor += amount;
  else t.incomeMinor += amount;
  t.netMinor = t.incomeMinor - t.expenseMinor;
}

/**
 * The rows' sums per date, kind and currency (and per `by`), each converted once with `toTarget` (`amount`; null: no
 * rate); the other fields are those of the sum's first row. Every figure adds its own sums: the totals per date, kind
 * and currency, so a converted month has the same total as on the Overview; a category's or a group's row also per
 * category or group, so it equals the category on /categories and the group's own report.
 */
function convertedSums<R extends { date: string; kind: string; currency: string; amountMinor: number }>(
  rows: readonly R[],
  toTarget: (amountMinor: number, from: string, date: string) => number | null,
  by: (row: R) => number = () => 0,
): (Omit<R, "kind"> & { kind: "expense" | "income"; amount: number | null })[] {
  const sums = new Map<string, R>();
  for (const r of rows) {
    const key = `${by(r)}|${r.date}|${r.kind}|${r.currency}`;
    const sum = sums.get(key);
    sums.set(key, sum ? { ...sum, amountMinor: sum.amountMinor + r.amountMinor } : r);
  }
  return [...sums.values()].map((s) => ({
    ...s,
    kind: s.kind as "expense" | "income",
    amount: toTarget(s.amountMinor, s.currency, s.date),
  }));
}

function sortRows(rows: ReportCategoryRow[]): ReportCategoryRow[] {
  return rows.sort(
    (a, b) => b.totalMinor - a.totalMinor || compareCategoryNames(a.name, b.name) || a.categoryId - b.categoryId,
  );
}

/**
 * One year of one currency (with `convert`: of every currency, converted into `currency`): the totals, the twelve
 * months, the comparison with the previous year and the category-by-month sums. `today` is the user's
 * (`todayInZone`); it decides the comparison's period for the current year. Invalid year → VALIDATION (field `year`).
 */
export async function getYearReport(
  userId: number,
  opts: { year: string; currency: string; today: string; groupId?: number; convert?: ConvertOption },
): Promise<YearReport> {
  if (!isValidYear(opts.year)) throw new ServiceError("VALIDATION", "Invalid year.", "year");
  if (typeof opts.currency !== "string" || !isValidCurrency(opts.currency)) {
    throw new ServiceError("VALIDATION", "Choose a valid currency.", "currency");
  }
  if (!isValidDate(opts.today)) throw new ServiceError("VALIDATION", "Invalid date.", "date");
  const { year, currency, convert } = opts;
  const narrow: Narrow = opts.groupId === undefined ? {} : { groupId: assertId(opts.groupId, "groupId", "group") };
  const previousYear = String(Number(year) - 1);
  const yearStart = `${year}-01-01`;
  const through = comparisonThrough(year, opts.today);

  const rows = await (await getDb())
    .select({
      date: transactions.date,
      kind: transactions.kind,
      currency: wallets.currency,
      categoryId: categories.id,
      name: categories.name,
      archived: sql<boolean>`${categories.archivedAt} is not null`,
      amountMinor: sql<number>`sum(${transactions.amountMinor})`.mapWith(Number),
    })
    .from(transactions)
    .innerJoin(wallets, eq(wallets.id, transactions.walletId))
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        ...currencyConditions(userId, convert ? null : currency, narrow),
        eq(categories.userId, userId),
        inArray(transactions.kind, ["expense", "income"]),
        gte(transactions.date, `${previousYear}-01-01`),
        lte(transactions.date, `${year}-12-31`),
      ),
    )
    .groupBy(transactions.date, transactions.kind, wallets.currency, categories.id);

  const toTarget = converter(currency, convert);
  const totals = zero();
  const current = zero();
  const previous = zero();
  const months = yearMonths(year).map((month) => ({ month, ...zero() }));
  const perCategory = new Map<number, ReportCategoryRow & { kind: "expense" | "income" }>();
  const missing = new Set<string>();

  for (const { date, kind, amount } of convertedSums(rows, toTarget)) {
    if (amount === null) continue;
    if (date < yearStart) {
      if (!through || date <= through.previous) add(previous, kind, amount);
      continue;
    }
    add(totals, kind, amount);
    if (!through || date <= through.current) add(current, kind, amount);
    add(months[Number(date.slice(5, 7)) - 1], kind, amount);
  }
  for (const r of rows) {
    const kind = r.kind as "expense" | "income";
    const amount = toTarget(r.amountMinor, r.currency, r.date);
    if (amount === null) {
      missing.add(r.currency);
      continue;
    }
    if (r.date < yearStart) continue;
    const m = Number(r.date.slice(5, 7)) - 1;
    let row = perCategory.get(r.categoryId);
    if (!row) {
      row = { categoryId: r.categoryId, name: r.name, archived: Boolean(r.archived), kind, months: Array(12).fill(0), totalMinor: 0 };
      perCategory.set(r.categoryId, row);
    }
    row.months[m] += amount;
    row.totalMinor += amount;
  }

  const rowsOf = (kind: "expense" | "income") =>
    sortRows(
      [...perCategory.values()]
        .filter((c) => c.kind === kind && c.totalMinor !== 0)
        .map((c) => ({ categoryId: c.categoryId, name: c.name, archived: c.archived, months: c.months, totalMinor: c.totalMinor })),
    );

  return {
    ...(convert ? { missingCurrencies: [...missing].sort() } : {}),
    year,
    totals,
    months,
    comparison: { previousYear, through, current, previous },
    expenseCategories: rowsOf("expense"),
    incomeCategories: rowsOf("income"),
  };
}

// ---------------------------------------------------------------------------------------------
// The month view

export type MonthCategoryRow = {
  categoryId: number;
  name: string;
  archived: boolean;
  /** The category's colour; a stored value outside the palette reads as null. */
  color: GroupColor | null;
  totalMinor: number;
};

export type MonthReport = {
  month: string;
  /** The whole month: every entry dated in it (future-dated ones included, like the Overview's month figures). */
  totals: YearTotals;
  /**
   * The month against the previous one. For the current month both run to the same day (`through`: today and
   * `addMonths(today, -1)`, clamped to the previous month's last day), so `current` can differ from `totals` by
   * entries dated after today; for a past month `through` is null and whole months are compared.
   */
  comparison: { previousMonth: string; through: { current: string; previous: string } | null; current: YearTotals; previous: YearTotals };
  /** Categories with an amount in the month, largest first (then the category name rule, then id). */
  expenseCategories: MonthCategoryRow[];
  incomeCategories: MonthCategoryRow[];
  /** One entry per wallet group with an amount in the month (archived groups included), by group id. */
  groups: { groupId: number; expenseMinor: number; incomeMinor: number }[];
  /** With `convert` only: currencies (sorted) left out because they have no rate. */
  missingCurrencies?: string[];
};

/**
 * One month of one currency (with `convert`: of every currency, converted into `currency`): the totals, the
 * comparison with the previous month, the category sums and the sums per wallet group. `today` is the user's
 * (`todayInZone`); it decides the comparison's period for the current month. Invalid month → VALIDATION (field
 * `month`), currency → (field `currency`), today → (field `date`).
 */
export async function getMonthReport(
  userId: number,
  opts: { month: string; currency: string; today: string; groupId?: number; convert?: ConvertOption },
): Promise<MonthReport> {
  if (!isValidPeriodMonth(opts.month)) throw new ServiceError("VALIDATION", "Invalid month.", "month");
  if (typeof opts.currency !== "string" || !isValidCurrency(opts.currency)) {
    throw new ServiceError("VALIDATION", "Choose a valid currency.", "currency");
  }
  if (!isValidDate(opts.today)) throw new ServiceError("VALIDATION", "Invalid date.", "date");
  const { month, currency, convert } = opts;
  const narrow: Narrow = opts.groupId === undefined ? {} : { groupId: assertId(opts.groupId, "groupId", "group") };
  const previousMonth = shiftMonth(month, -1);
  const monthStart = `${month}-01`;
  const through = monthComparisonThrough(month, opts.today);

  const rows = await (await getDb())
    .select({
      date: transactions.date,
      kind: transactions.kind,
      currency: wallets.currency,
      groupId: wallets.groupId,
      categoryId: categories.id,
      name: categories.name,
      color: categories.color,
      archived: sql<boolean>`${categories.archivedAt} is not null`,
      amountMinor: sql<number>`sum(${transactions.amountMinor})`.mapWith(Number),
    })
    .from(transactions)
    .innerJoin(wallets, eq(wallets.id, transactions.walletId))
    .innerJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        ...currencyConditions(userId, convert ? null : currency, narrow),
        eq(categories.userId, userId),
        inArray(transactions.kind, ["expense", "income"]),
        gte(transactions.date, `${previousMonth}-01`),
        lte(transactions.date, monthRange(month).to),
      ),
    )
    .groupBy(transactions.date, transactions.kind, wallets.currency, wallets.groupId, categories.id);

  const toTarget = converter(currency, convert);
  const totals = zero();
  const current = zero();
  const previous = zero();
  const perCategory = new Map<number, MonthCategoryRow & { kind: "expense" | "income" }>();
  const perGroup = new Map<number, { groupId: number; expenseMinor: number; incomeMinor: number }>();
  const missing = new Set<string>();

  for (const { date, kind, currency: from, amount } of convertedSums(rows, toTarget)) {
    if (amount === null) {
      missing.add(from);
      continue;
    }
    if (date < monthStart) {
      if (!through || date <= through.previous) add(previous, kind, amount);
      continue;
    }
    add(totals, kind, amount);
    if (!through || date <= through.current) add(current, kind, amount);
  }
  const shown = rows.filter((r) => r.date >= monthStart);
  for (const r of convertedSums(shown, toTarget, (row) => row.categoryId)) {
    if (r.amount === null) continue;
    let row = perCategory.get(r.categoryId);
    if (!row) {
      row = {
        categoryId: r.categoryId,
        name: r.name,
        archived: Boolean(r.archived),
        color: isGroupColor(r.color) ? r.color : null,
        kind: r.kind,
        totalMinor: 0,
      };
      perCategory.set(r.categoryId, row);
    }
    row.totalMinor += r.amount;
  }
  for (const r of convertedSums(shown, toTarget, (row) => row.groupId)) {
    if (r.amount === null) continue;
    let group = perGroup.get(r.groupId);
    if (!group) {
      group = { groupId: r.groupId, expenseMinor: 0, incomeMinor: 0 };
      perGroup.set(r.groupId, group);
    }
    if (r.kind === "expense") group.expenseMinor += r.amount;
    else group.incomeMinor += r.amount;
  }

  const rowsOf = (kind: "expense" | "income"): MonthCategoryRow[] =>
    [...perCategory.values()]
      .filter((c) => c.kind === kind && c.totalMinor !== 0)
      .map((c) => ({ categoryId: c.categoryId, name: c.name, archived: c.archived, color: c.color, totalMinor: c.totalMinor }))
      .sort((a, b) => b.totalMinor - a.totalMinor || compareCategoryNames(a.name, b.name) || a.categoryId - b.categoryId);

  return {
    ...(convert ? { missingCurrencies: [...missing].sort() } : {}),
    month,
    totals,
    comparison: { previousMonth, through, current, previous },
    expenseCategories: rowsOf("expense"),
    incomeCategories: rowsOf("income"),
    groups: [...perGroup.values()]
      .filter((g) => g.expenseMinor !== 0 || g.incomeMinor !== 0)
      .sort((a, b) => a.groupId - b.groupId),
  };
}
