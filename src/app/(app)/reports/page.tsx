import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ConversionNotes, ConvertSwitch } from "@/components/dashboard/conversion";
import { CategoryYearTable } from "@/components/reports/category-year-table";
import { MonthBreakdown, MonthIncome, type GroupLineItem } from "@/components/reports/month-breakdown";
import { PeriodSwitcher } from "@/components/reports/period-switcher";
import { YearChart } from "@/components/reports/year-chart";
import { ChartIcon, PlusIcon, WalletIcon } from "@/components/shell/icons";
import { listHref } from "@/components/transactions/list-params";
import { Card, CurrencySwitch, EmptyState, InsightCard, LinkButton, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { exchangeRatesEnabled } from "@/lib/config";
import { formatMonth, monthRange, shiftMonth, todayInZone } from "@/lib/dates";
import { getGroupScope } from "@/lib/group-scope";
import { formatMoney } from "@/lib/money";
import {
  monthConversionNotes,
  overviewHref,
  ratesHref,
  ratesNeeded,
  resolveOverviewCurrency,
  resolveOverviewView,
  toneOf,
  type OverviewView,
} from "@/lib/overview";
import {
  comparisonSub,
  monthPeriodLabel,
  periodLabel,
  previousMonthLabel,
  reportsHref,
  reportsMonthHref,
  resolveReportPeriod,
} from "@/lib/reports";
import { getConversion, RATES_SOURCE } from "@/server/exchange-rates";
import { listUserCurrencies, pickDefaultCurrency, pickDefaultCurrencyBetween } from "@/server/insights";
import { getMonthReport, getYearReport, type YearTotals } from "@/server/reports";
import { listWallets } from "@/server/wallets";

export const metadata: Metadata = { title: "Reports" };

type Props = {
  searchParams: Promise<{
    month?: string | string[];
    year?: string | string[];
    currency?: string | string[];
    view?: string | string[];
  }>;
};

const headLink =
  "inline-flex min-h-11 items-center rounded-md text-[13px] font-semibold text-accent-hover hover:underline sm:min-h-0 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The Income / Expenses / Net cards of both views, each with its comparison line. */
function TotalsCards({
  totals,
  comparison,
  previousLabel,
  currency,
}: {
  totals: YearTotals;
  comparison: { through: { current: string; previous: string } | null; current: YearTotals; previous: YearTotals };
  previousLabel: string;
  currency: string;
}) {
  const money = (minor: number, signed = false) => formatMoney(minor, currency, { signed });
  const sub = (measure: "income" | "expense" | "net") => {
    const key = measure === "income" ? "incomeMinor" : measure === "expense" ? "expenseMinor" : "netMinor";
    return comparisonSub({
      measure,
      total: totals[key],
      current: comparison.current[key],
      previous: comparison.previous[key],
      previousLabel,
      currency,
      through: comparison.through,
      previousEmpty: comparison.previous.incomeMinor === 0 && comparison.previous.expenseMinor === 0,
    });
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5">
      <InsightCard title="Income" value={money(totals.incomeMinor)} tone="income" sub={sub("income")} />
      <InsightCard title="Expenses" value={money(totals.expenseMinor)} sub={sub("expense")} />
      <InsightCard
        title="Net"
        value={money(totals.netMinor, true)}
        tone={toneOf(totals.netMinor)}
        sub={sub("net")}
        className="col-span-2 sm:col-span-1"
      />
    </div>
  );
}

/**
 * /reports — one year (the default: its totals against the previous year, a month-by-month chart and the
 * category-by-month tables) or, with `?month=`, one month (its totals against the previous month, where the money went
 * by category and wallet group, and the income by category). Currency, "All in <currency>" and the wallet-group scope
 * work exactly as on the Overview.
 */
export default async function ReportsPage({ searchParams }: Props) {
  const user = await requireUser();
  const params = await searchParams;
  const today = todayInZone(user.timeZone);
  const maxMonth = today.slice(0, 7);
  const maxYear = today.slice(0, 4);
  const period = resolveReportPeriod({ month: params.month, year: params.year }, today);
  const scope = await getGroupScope();
  const { selected } = scope;
  const groupId = selected?.id;
  const { from, to } =
    period.kind === "year" ? { from: `${period.year}-01-01`, to: `${period.year}-12-31` } : monthRange(period.month);

  // The Overview's rule: a held `?currency=` (archived wallets included) wins, else the period's busiest currency;
  // with only archived wallets their first currency by code.
  const held = [...new Set((await listWallets(user.id, { includeArchived: true, groupId })).map((w) => w.currency))].sort();
  const resolved = await resolveOverviewCurrency(params.currency, held, () =>
    period.kind === "year"
      ? pickDefaultCurrencyBetween(user.id, from, to, { groupId })
      : pickDefaultCurrency(user.id, period.month, { groupId }),
  );
  const currency = resolved.currency ?? held[0] ?? null;

  if (currency === null) {
    return (
      <>
        <PageHeader title="Reports" />
        <Card>
          <EmptyState
            icon={<WalletIcon className="size-8" />}
            title={selected ? `No wallets in ${selected.name}` : "Create your first wallet"}
            description="Reports add up your income and expenses: a whole year month by month, or one month by category."
            action={
              <LinkButton href="/wallets/new">
                <PlusIcon className="size-4" />
                New wallet
              </LinkButton>
            }
          />
        </Card>
      </>
    );
  }

  const explicit = resolved.explicit;
  const canSwitchView = held.some((c) => c !== currency);
  const view: OverviewView = canSwitchView ? resolveOverviewView(params.view) : "all";
  const currencyOnly = view === "only" || !canSwitchView;
  const hrefFor = (code: string | null, v: OverviewView) =>
    period.kind === "year" ? reportsHref(period.year, code, maxYear, v) : reportsMonthHref(period.month, code, v);
  const here = hrefFor(explicit ? currency : null, view);
  const toRates = ratesHref(here);
  const activeCurrencies = await listUserCurrencies(user.id, { groupId });
  const label = period.kind === "year" ? period.year : formatMonth(period.month);
  const viewOnly = view === "only" ? ("only" as const) : undefined;
  const stripParams = { page: 1, currency, view: viewOnly };

  // One conversion for the shown and the previous period (the comparison needs both): one range of provider days, so
  // at most one request, and none when the stored days already cover it.
  const convertFrom =
    period.kind === "year" ? `${Number(period.year) - 1}-01-01` : monthRange(shiftMonth(period.month, -1)).from;
  const convert = canSwitchView && view === "all" ? await getConversion(user.id, convertFrom, to) : undefined;
  const isCurrent = period.kind === "year" ? period.year === maxYear : period.month === maxMonth;
  const lastDate = isCurrent ? today : to;

  const report =
    period.kind === "year"
      ? { kind: "year" as const, ...(await getYearReport(user.id, { year: period.year, currency, today, groupId, convert })) }
      : { kind: "month" as const, ...(await getMonthReport(user.id, { month: period.month, currency, today, groupId, convert })) };

  const missing = report.missingCurrencies ?? [];
  const notes = convert
    ? monthConversionNotes({
        currency,
        conv: convert,
        firstDate: from,
        lastDate,
        held,
        missing,
        ratesOn: exchangeRatesEnabled(),
        source: RATES_SOURCE,
      })
    : [];
  const need = convert ? ratesNeeded(currency, missing, convert, lastDate) : [];
  const isEmpty = report.expenseCategories.length === 0 && report.incomeCategories.length === 0;

  let body: ReactNode;
  if (isEmpty) {
    const dated = `dated in ${label}${selected ? ` in ${selected.name}` : ""}`;
    body = (
      <Card>
        <EmptyState
          icon={<ChartIcon className="size-8" />}
          title={missing.length > 0 ? `Nothing to show for ${label}` : `No entries in ${label}`}
          description={
            missing.length > 0
              ? `No income or expense ${dated} could be converted into ${currency}. Transfers between wallets are not counted.`
              : `There is no income or expense${currencyOnly ? ` in ${currency}` : ""} ${dated}. Transfers between wallets are not counted.`
          }
        />
      </Card>
    );
  } else if (report.kind === "year") {
    const { year } = report;
    const { totals, comparison } = report;
    const elapsed = isCurrent ? Number(today.slice(5, 7)) : 12;
    body = (
      <>
        <section aria-labelledby="year-totals" className="flex flex-col gap-2">
          <h2 id="year-totals" className="text-sm font-semibold text-muted-foreground">
            {comparison.through
              ? `${year} so far, against the same period of ${comparison.previousYear} (${periodLabel(comparison.through.current)})`
              : `The whole of ${year}, against ${comparison.previousYear}`}
          </h2>
          <TotalsCards totals={totals} comparison={comparison} previousLabel={comparison.previousYear} currency={currency} />
        </section>

        <section
          aria-labelledby="year-months"
          className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-4 sm:px-7 sm:py-6"
        >
          <h2 id="year-months" className="text-base font-semibold text-foreground">
            Month by month
          </h2>
          <YearChart
            year={year}
            currency={currency}
            months={report.months}
            elapsed={elapsed}
            hrefFor={(month) => reportsMonthHref(month, currency, view)}
          />
        </section>

        {(["expense", "income"] as const).map((kind) => (
          <CategoryYearTable
            key={kind}
            kind={kind}
            year={year}
            currency={currency}
            rows={kind === "expense" ? report.expenseCategories : report.incomeCategories}
            monthTotals={report.months.map((m) => (kind === "expense" ? m.expenseMinor : m.incomeMinor))}
            total={kind === "expense" ? totals.expenseMinor : totals.incomeMinor}
            hrefs={{
              cell: (category, month) => listHref({ ...stripParams, month, categories: [category] }),
              rowTotal: (category) => listHref({ ...stripParams, categories: [category], from, to }),
              monthTotal: (month) => listHref({ ...stripParams, month, kind }),
            }}
          />
        ))}
      </>
    );
  } else {
    const { month, totals, comparison } = report;
    const previousLabel = previousMonthLabel(comparison.previousMonth, month);
    const rowHref = (categoryId: number) => listHref({ ...stripParams, month, categories: [categoryId] });
    const spentIn = new Map(report.groups.map((g) => [g.groupId, g.expenseMinor]));
    const archivedSpent = scope.archivedGroups.filter((g) => (spentIn.get(g.id) ?? 0) !== 0);
    const groupLine: GroupLineItem[] | null =
      !selected && (scope.groups.length >= 2 || archivedSpent.length > 0)
        ? [
            ...scope.groups.map((g) => ({ id: g.id, name: g.name, color: g.color, expenseMinor: spentIn.get(g.id) ?? 0, archived: false })),
            ...archivedSpent.map((g) => ({ id: g.id, name: g.name, color: g.color, expenseMinor: spentIn.get(g.id) ?? 0, archived: true })),
          ]
        : null;
    body = (
      <>
        <section aria-labelledby="month-totals" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <h2 id="month-totals" className="text-sm font-semibold text-muted-foreground">
              {comparison.through
                ? `${label} so far, against the same days of ${previousLabel} (${monthPeriodLabel(comparison.through.current)})`
                : `The whole of ${label}, against ${previousLabel}`}
            </h2>
            <Link href={overviewHref(month, currency, maxMonth, "/", view)} className={headLink}>
              Day by day on the Overview
            </Link>
          </div>
          <TotalsCards totals={totals} comparison={comparison} previousLabel={previousLabel} currency={currency} />
        </section>

        <div className="grid grid-cols-1 items-start gap-4 sm:gap-5 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <MonthBreakdown
              month={month}
              currency={currency}
              rows={report.expenseCategories}
              rowHref={rowHref}
              categoriesHref={overviewHref(month, currency, maxMonth, "/categories", view)}
              currencyOnly={currencyOnly}
              groupLine={groupLine}
              returnTo={here}
            />
          </div>
          <MonthIncome month={month} currency={currency} rows={report.incomeCategories} rowHref={rowHref} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description={`${label} · ${currency}${selected ? ` · ${selected.name}` : ""}`}
        actions={
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
            <PeriodSwitcher period={period} maxMonth={maxMonth} currency={explicit ? currency : null} view={view} />
            {(activeCurrencies.length > 1 || !activeCurrencies.includes(currency)) && (
              <CurrencySwitch currencies={activeCurrencies} value={currency} hrefFor={(code) => hrefFor(code, view)} />
            )}
            {canSwitchView && (
              <ConvertSwitch
                currency={currency}
                view={view}
                allHref={hrefFor(currency, "all")}
                onlyHref={hrefFor(currency, "only")}
                ratesHref={toRates}
              />
            )}
          </div>
        }
      />
      <div className="flex flex-col gap-4 sm:gap-5">
        <ConversionNotes notes={notes} need={need} ratesHref={ratesHref(here, need)} className="-mt-2" />
        {body}
      </div>
    </>
  );
}
