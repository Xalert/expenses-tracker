// The /reports page rendered to HTML on PGlite data: the empty year, the current year's future months, the currency
// and view switches, and the links out of the chart and the tables; the month view, its "Where it went" and "Income"
// cards and the period dropdown, also rendered on their own.
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type ScopeGroup = { id: number; name: string; color: string | null };
const session = vi.hoisted(() => ({
  userId: 0,
  selected: null as null | { id: number; name: string },
  groups: [] as ScopeGroup[],
  archivedGroups: [] as ScopeGroup[],
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: session.userId, timeZone: "Europe/Berlin" }) }));
vi.mock("@/lib/group-scope", () => ({
  getGroupScope: async () => ({ groups: session.groups, archivedGroups: session.archivedGroups, selected: session.selected }),
}));

import ReportsPage from "@/app/(app)/reports/page";
import { MonthBreakdown, MonthIncome } from "@/components/reports/month-breakdown";
import { PeriodSwitcher } from "@/components/reports/period-switcher";
import type { MonthCategoryRow } from "@/server/reports";
import { createTransaction } from "@/server/transactions";
import { archiveWalletGroup, createWalletGroup, listWalletGroups } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "./helpers";

type User = Awaited<ReturnType<typeof makeUser>>;
let alice: User;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T12:00:00Z"));
  vi.stubEnv("EXCHANGE_RATES", "false");
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  const db = await useFreshDb();
  alice = await makeUser(db, "alice@example.com");
  session.userId = alice.id;
  session.selected = null;
  session.groups = [];
  session.archivedGroups = [];
});

const wallet = async (currency = "EUR", groupId?: number) =>
  (await createWallet(alice.id, { name: `${currency} wallet`, currency, initialBalanceMinor: 0, groupId })).id;
const spend = (walletId: number, amountMinor: number, date: string, category = "Food") =>
  createTransaction(alice.id, { walletId, kind: "expense", categoryId: alice.cat(category), amountMinor, date });
const earn = (walletId: number, amountMinor: number, date: string) =>
  createTransaction(alice.id, { walletId, kind: "income", categoryId: alice.cat("Salary"), amountMinor, date });

async function render(params: Record<string, string> = {}): Promise<string> {
  return renderToStaticMarkup(await ReportsPage({ searchParams: Promise.resolve(params) }));
}

describe("/reports", () => {
  it("without wallets, offers to create one", async () => {
    const html = await render();
    expect(html).toContain("Create your first wallet");
    expect(html).not.toContain('role="img"');
  });

  it("shows an empty state for a year without entries, with the year stepper", async () => {
    const eur = await wallet();
    await spend(eur, 1000, "2026-03-01");
    const html = await render({ year: "2024" });
    expect(html).toContain("No entries in 2024");
    expect(html).not.toContain('role="img"');
    expect(html).not.toContain("Expenses by category");
    expect(html).toContain('href="/reports?year=2023"');
    expect(html).toContain('href="/reports?year=2025"');
    expect(html).toContain(">This year<");
  });

  it("the current year: same-period comparison, future months not yet happened and not linked, no next year", async () => {
    const eur = await wallet();
    await spend(eur, 1000, "2026-03-04");
    await earn(eur, 5000, "2026-03-31");
    await spend(eur, 400, "2025-03-10");
    const html = await render();
    expect(html).toContain("2026 so far, against the same period of 2025 (1 Jan – 25 Nov)");
    expect(html).toContain("vs €4.00 in 2025 · +150%");
    expect(html).toContain('role="img"');
    // January to November link to the month's report (in the shown currency); December has not happened.
    expect(html).toContain('href="/reports?month=2026-03&amp;currency=EUR"');
    expect(html).toContain('href="/reports?month=2026-11&amp;currency=EUR"');
    expect(html).toContain("March 2026: income €50.00, expenses €10.00, net +€40.00. Open the month&#x27;s report");
    expect(html).not.toContain("month=2026-12");
    expect(html).toContain("December 2026: not yet");
    expect(html).toContain("December has not happened yet.");
    expect(html).not.toContain("Next year");
    expect(html).not.toContain(">This year<");
    // The period dropdown's quick link to the current month's report.
    expect(html).toContain('href="/reports?month=2026-11">This month<');
    // The tables: a cell, a row total and a month total link to the filtered list.
    expect(html).toContain(`href="/transactions?month=2026-03&amp;category=${alice.cat("Food")}&amp;currency=EUR"`);
    expect(html).toContain(`href="/transactions?category=${alice.cat("Food")}&amp;from=2026-01-01&amp;to=2026-12-31&amp;currency=EUR"`);
    expect(html).toContain('href="/transactions?month=2026-03&amp;kind=income&amp;currency=EUR"');
    expect(html).toContain('aria-label="Food, March 2026: €10.00"');
  });

  it("a past year compares with the whole previous year", async () => {
    const eur = await wallet();
    await spend(eur, 1000, "2025-03-04");
    const html = await render({ year: "2025" });
    expect(html).toContain("The whole of 2025, against 2024");
    expect(html).toContain("nothing in 2024");
    expect(html).toContain('href="/reports?month=2025-12&amp;currency=EUR"');
    expect(html).not.toContain("not yet");
    // A future year is clamped to the current one.
    expect(await render({ year: "2031" })).toContain("No entries in 2026");
  });

  it("one currency: no currency switch and no conversion switch", async () => {
    await spend(await wallet(), 1000, "2026-03-04");
    const html = await render();
    expect(html).not.toContain('aria-label="Currency"');
    expect(html).not.toContain("Currencies counted");
  });

  it("several currencies: both switches, All in by default, the conversion notes and the missing rate", async () => {
    await spend(await wallet(), 1000, "2026-03-04");
    await spend(await wallet("USD"), 2000, "2026-03-04");
    const html = await render({ currency: "EUR" });
    expect(html).toContain('aria-label="Currency"');
    expect(html).toContain("All in EUR");
    expect(html).toContain("Not included: wallets in USD");
    expect(html).toContain("Enter a rate for USD");
    // "EUR only" keeps view=only in the stepper and the links out.
    const only = await render({ currency: "EUR", view: "only" });
    expect(only).toContain('href="/reports?year=2025&amp;currency=EUR&amp;view=only"');
    expect(only).toContain("view=only");
    expect(only).not.toContain("Not included");
  });

  it("follows the selected wallet group", async () => {
    const work = await createWalletGroup(alice.id, { name: "Work" });
    await spend(await wallet(), 1000, "2026-03-04");
    await spend(await wallet("EUR", work.id), 300, "2026-04-04", "Transport");
    session.selected = { id: work.id, name: "Work" };
    const html = await render();
    expect(html).toContain("2026 · EUR · Work");
    expect(html).toContain("Transport");
    expect(html).not.toContain(">Food<");
  });
});

describe("/reports?month=", () => {
  it("a past month: totals against the whole previous month, the category rows and the income card", async () => {
    const eur = await wallet();
    await spend(eur, 1000, "2026-10-04");
    await spend(eur, 3000, "2026-10-20", "Bills");
    await earn(eur, 5000, "2026-10-31");
    await spend(eur, 2000, "2026-09-10");
    const html = await render({ month: "2026-10" });
    expect(html).toContain("October 2026 · EUR");
    expect(html).toContain("The whole of October 2026, against September");
    expect(html).toContain("vs €20.00 in September · +100%");
    expect(html).toContain("nothing in September"); // income
    expect(html).toContain('href="/?month=2026-10&amp;currency=EUR">Day by day on the Overview<');
    expect(html).toContain("Where it went");
    expect(html).toContain('href="/categories?month=2026-10&amp;currency=EUR">All categories<');
    // Largest first, each row a link to its entries; no fold for two rows.
    expect(html.indexOf("Bills, €30.00, 75% of the month&#x27;s spending")).toBeLessThan(html.indexOf("Food, €10.00, 25%"));
    expect(html).toContain(`href="/transactions?month=2026-10&amp;category=${alice.cat("Food")}&amp;currency=EUR"`);
    expect(html).not.toContain("<details");
    expect(html).toContain(`href="/transactions?month=2026-10&amp;category=${alice.cat("Salary")}&amp;currency=EUR"`);
    expect(html).toContain("Salary, €50.00, 100% of the month&#x27;s income");
    // No year chart or tables; one group: no group line.
    expect(html).not.toContain('role="img"');
    expect(html).not.toContain("Spending by wallet group");
    // The period control: the month, the year and the current month.
    expect(html).toContain("October 2026<");
    expect(html).toContain('href="/reports">All of 2026<');
    expect(html).toContain('href="/reports?month=2026-11">This month<');
    expect(html).toContain('aria-label="Next month, November 2026"');
  });

  it("the current month: the same days of the previous month, no next month; January names December with its year", async () => {
    const eur = await wallet();
    await spend(eur, 1000, "2026-11-03");
    await spend(eur, 500, "2026-11-28");
    await spend(eur, 400, "2026-10-03");
    const html = await render({ month: "2026-11" });
    expect(html).toContain("November 2026 so far, against the same days of October (1 – 25 Nov)");
    expect(html).toContain("€10.00 by 25 Nov vs €4.00 in October · +150%");
    expect(html).not.toContain("Next month");
    expect(html).not.toContain(">This month<");
    // A later month is clamped to the current one.
    expect(await render({ month: "2027-02" })).toContain("November 2026 so far");

    await spend(eur, 100, "2026-01-05");
    expect(await render({ month: "2026-01" })).toContain("The whole of January 2026, against December 2025");
  });

  it("empty month, a month with only income, and no income", async () => {
    const eur = await wallet();
    await earn(eur, 5000, "2026-10-31");
    await spend(eur, 100, "2026-09-03");
    expect(await render({ month: "2024-03" })).toContain("No entries in March 2024");
    const income = await render({ month: "2026-10" });
    expect(income).toContain("Nothing spent in October 2026 in EUR.");
    const spent = await render({ month: "2026-09" });
    expect(spent).toContain("No income in September 2026.");
  });

  it("several groups: the group line posts the group; a selected group hides it; an archived group with spending is text", async () => {
    const work = await createWalletGroup(alice.id, { name: "Work", color: "teal" });
    const old = await createWalletGroup(alice.id, { name: "Old" });
    await spend(await wallet(), 1000, "2026-10-04");
    await spend(await wallet("EUR", old.id), 40, "2026-10-05");
    await archiveWalletGroup(alice.id, old.id);
    const all = await listWalletGroups(alice.id);
    session.groups = all.filter((g) => g.archivedAt === null);
    session.archivedGroups = all.filter((g) => g.archivedAt !== null);
    const html = await render({ month: "2026-10", currency: "EUR" });
    expect(html).toContain('aria-label="Spending by wallet group"');
    expect(html).toContain('aria-label="Show only Personal, €10.00 spent"');
    expect(html).toContain('aria-label="Show only Work, €0.00 spent"');
    expect(html).toContain(`name="groupId" value="${work.id}"`);
    expect(html).toContain('name="returnTo" value="/reports?month=2026-10&amp;currency=EUR"');
    expect(html).toContain('data-group-color="teal"');
    expect(html).toContain("Old · archived");
    expect(html).not.toContain("Show only Old");

    await spend(await wallet("EUR", work.id), 300, "2026-10-06", "Transport");
    session.selected = { id: work.id, name: "Work" };
    const narrowed = await render({ month: "2026-10" });
    expect(narrowed).toContain("October 2026 · EUR · Work");
    expect(narrowed).not.toContain("Spending by wallet group");
  });
});

describe("MonthBreakdown and MonthIncome", () => {
  const rowsOf = (n: number): MonthCategoryRow[] =>
    Array.from({ length: n }, (_, i) => ({
      categoryId: i + 1,
      name: `Cat ${i + 1}`,
      archived: i === 1,
      color: i === 0 ? ("amber" as const) : null,
      totalMinor: (n - i) * 1000,
    }));
  const breakdown = (rows: MonthCategoryRow[], extra: Partial<Parameters<typeof MonthBreakdown>[0]> = {}) =>
    renderToStaticMarkup(
      <MonthBreakdown
        month="2026-10"
        currency="EUR"
        rows={rows}
        rowHref={(id) => `/transactions?category=${id}`}
        categoriesHref="/categories"
        currencyOnly={false}
        groupLine={null}
        returnTo="/reports?month=2026-10"
        {...extra}
      />,
    );

  it("nine categories: every row, no fold; the colour dot and archived mark", () => {
    const html = breakdown(rowsOf(9));
    expect(html).not.toContain("<details");
    expect(html.match(/href="\/transactions\?category=/g)).toHaveLength(9);
    expect(html).toContain('data-group-color="amber"');
    expect(html).toContain("Cat 2, archived, €80.00");
    expect(html).toContain(">archived<");
  });

  it("twelve categories: eight rows, then a fold of four that continues the numbering", () => {
    const html = breakdown(rowsOf(12)); // 12 000 … 1 000: total 78 000; the last four 10 000 → 13%
    expect(html).toContain("<details");
    expect(html).toContain("4 more categories");
    expect(html).toContain('aria-label="4 more categories, €100.00, 13% of the month&#x27;s spending"');
    expect(html).toContain('<ol start="9"');
    expect(html.match(/href="\/transactions\?category=/g)).toHaveLength(12);
  });

  it("the empty line names the currency only when it alone is counted", () => {
    expect(breakdown([])).toContain("Nothing spent in October 2026.");
    expect(breakdown([], { currencyOnly: true })).toContain("Nothing spent in October 2026 in EUR.");
  });

  it("the income card: rows with their share, or the empty line", () => {
    const html = renderToStaticMarkup(
      <MonthIncome month="2026-10" currency="EUR" rows={rowsOf(2)} rowHref={(id) => `/transactions?category=${id}`} />,
    );
    expect(html).toContain("Cat 1, €20.00, 67% of the month&#x27;s income");
    expect(html).toContain("text-income");
    expect(
      renderToStaticMarkup(<MonthIncome month="2026-10" currency="EUR" rows={[]} rowHref={() => "/"} />),
    ).toContain("No income in October 2026.");
  });
});

describe("PeriodSwitcher", () => {
  const sw = (props: Parameters<typeof PeriodSwitcher>[0]) => renderToStaticMarkup(<PeriodSwitcher {...props} />);

  it("the year view: steps years, links to this month and (for a past year) this year", () => {
    const current = sw({ period: { kind: "year", year: "2026" }, maxMonth: "2026-11", currency: null, view: "all" });
    expect(current).toContain('aria-label="Previous year, 2025"');
    expect(current).toContain('href="/reports?year=2025"');
    expect(current).not.toContain("Next year");
    expect(current).toContain('href="/reports?month=2026-11">This month<');
    expect(current).not.toContain("This year");
    expect(current).toContain('aria-haspopup="dialog"');
    expect(current).toContain('aria-label="2026, choose a period"');

    const past = sw({ period: { kind: "year", year: "2024" }, maxMonth: "2026-11", currency: "USD", view: "only" });
    expect(past).toContain('href="/reports?year=2025&amp;currency=USD&amp;view=only"');
    expect(past).toContain('href="/reports?currency=USD&amp;view=only">This year<');
    expect(past).toContain('href="/reports?month=2026-11&amp;currency=USD&amp;view=only">This month<');
  });

  it("the month view: steps months, inert at the current month, links to the whole year", () => {
    const current = sw({ period: { kind: "month", month: "2026-11" }, maxMonth: "2026-11", currency: null, view: "all" });
    expect(current).toContain("November 2026");
    expect(current).toContain('href="/reports?month=2026-10"');
    expect(current).not.toContain("Next month");
    expect(current).toContain('href="/reports">All of 2026<');
    expect(current).not.toContain(">This month<");

    const past = sw({ period: { kind: "month", month: "2025-12" }, maxMonth: "2026-11", currency: "EUR", view: "all" });
    expect(past).toContain('aria-label="Next month, January 2026"');
    expect(past).toContain('href="/reports?month=2026-01&amp;currency=EUR"');
    expect(past).toContain('href="/reports?year=2025&amp;currency=EUR">All of 2025<');
    expect(past).toContain('href="/reports?month=2026-11&amp;currency=EUR">This month<');
  });
});
