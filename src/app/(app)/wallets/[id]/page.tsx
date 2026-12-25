import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MonthSwitcher } from "@/components/dashboard/month-switcher";
import { AddButton } from "@/components/shell/add-button";
import { DayList } from "@/components/transactions/day-list";
import { InlineEditProvider } from "@/components/transactions/inline-edit";
import { InsightCard, LinkButton, headlineAmountClass } from "@/components/ui";
import { ReconcileForm } from "@/components/wallets/reconcile-form";
import { WalletMenu } from "@/components/wallets/wallet-menu";
import { WalletMonthChart } from "@/components/wallets/wallet-month-chart";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { currencyName } from "@/lib/currencies";
import { formatMonth, isValidPeriodMonth, todayInZone } from "@/lib/dates";
import { walletDayAside } from "@/lib/day-labels";
import { formatMoney } from "@/lib/money";
import { monthName } from "@/lib/overview";
import { listCategories } from "@/server/categories";
import { tagOptions, toCategoryOptions } from "../../transactions/form-options";
import { getWalletMonth } from "@/server/insights";
import { countRecurringForWallet } from "@/server/recurring";
import { listWalletClosingBalances } from "@/server/reconcile";
import { listTransactions } from "@/server/transactions";
import { getWallet, listWallets } from "@/server/wallets";
import { reconcileWalletAction } from "../actions";
import { parseWalletId } from "../form-input";

/** The month's entries on this page: no pagination here; "Open in Transactions" has the full list. */
const MONTH_LIMIT = 200;

type Props = {
  params: Promise<{ id: string }>;
  /** `reconcile=1` opens the "Reconcile balance" panel (the wallet menu links there). */
  searchParams: Promise<{ month?: string | string[]; reconcile?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const user = await getCurrentUser();
  const walletId = parseWalletId((await params).id);
  const wallet = user && walletId ? await getWallet(user.id, walletId) : null;
  return { title: wallet?.name ?? "Wallet" };
}

const KIND_PILLS = [
  { kind: "expense", label: "Expense", dot: "bg-expense-dot" },
  { kind: "income", label: "Income", dot: "bg-income" },
  { kind: "transfer", label: "Transfer", dot: "bg-transfer" },
] as const;

export default async function WalletPage({ params, searchParams }: Props) {
  const user = await requireUser();
  const walletId = parseWalletId((await params).id);
  const today = todayInZone(user.timeZone);
  // The balance at the end of today, as on /wallets and the Overview: entries dated later are "projected" on this
  // page (the day headers), so they are left out, and a reconciliation as of today makes it exactly the balance typed.
  const wallet = walletId ? await getWallet(user.id, walletId, { balanceOn: today }) : null;
  if (!wallet) notFound();

  const sp = await searchParams;
  const maxMonth = today.slice(0, 7);
  const requested = typeof sp.month === "string" && isValidPeriodMonth(sp.month) ? sp.month : maxMonth;
  const month = requested > maxMonth ? maxMonth : requested;
  const isCurrentMonth = month === maxMonth;
  const data = await getWalletMonth(user.id, wallet.id, month, { today });
  if (!data) notFound();

  const archived = wallet.archivedAt !== null;
  // A wallet of an archived group is hidden like an archived one (the pickers do not offer it), so no add buttons.
  const hidden = archived || wallet.groupArchived;
  const self = `/wallets/${wallet.id}`;
  const pageHref = isCurrentMonth ? self : `${self}?month=${month}`;
  const reconcileHref = `${self}?${isCurrentMonth ? "" : `month=${month}&`}reconcile=1`;
  const reconcileOpen = !hidden && sp.reconcile === "1";
  const balanceToday = wallet.balanceMinor;
  const projectedMinor = wallet.balanceMinor + wallet.laterChangeMinor;
  const reconcileData = reconcileOpen ? await listWalletClosingBalances(user.id, wallet.id, today) : null;
  const money = (minor: number, opts?: { signed?: boolean }) => formatMoney(minor, wallet.currency, opts);
  const { items, total } = await listTransactions(user.id, { walletId: wallet.id, month, limit: MONTH_LIMIT });
  const closingByDate = new Map(data.days.map((d) => [d.date, d.closingMinor]));
  // Days after today: the balance the future-dated entries lead to, labelled "projected".
  const projectedByDate = new Map(data.projectedDays.map((d) => [d.date, d.closingMinor]));
  const endMinor = data.days.at(-1)?.closingMinor ?? data.openingMinor;
  const sinceStart = endMinor - data.openingMinor;
  const name = monthName(month);

  const walletOptions = (await listWallets(user.id, { includeArchived: true })).map((w) => ({
    id: w.id,
    name: w.name,
    currency: w.currency,
    archived: w.archivedAt !== null || w.groupArchived,
  }));
  // Archived included and flagged: each row editor keeps only the one its entry uses (`InlineEditPanel`).
  const categoryOptions = toCategoryOptions(await listCategories(user.id, undefined, { includeArchived: true }));
  const transactionsHref = `/transactions?wallet=${wallet.id}&month=${month}`;

  return (
    <>
      {!hidden && <AddButton href={`/transactions/new?wallet=${wallet.id}`} />}

      <nav aria-label="Breadcrumb" className="mb-3 text-sm">
        <ol className="flex min-w-0 items-center gap-1.5">
          <li>
            <Link href="/wallets" className="font-semibold text-muted-foreground hover:text-foreground hover:underline">
              Wallets
            </Link>
          </li>
          <li aria-hidden="true" className="text-muted-foreground">
            /
          </li>
          <li aria-current="page" className="min-w-0 truncate font-semibold text-foreground">
            {wallet.name}
          </li>
        </ol>
      </nav>

      <div className="flex flex-col gap-4 sm:gap-5">
        <section
          aria-labelledby="wallet-heading"
          className="flex flex-col gap-5 rounded-[20px] border border-border bg-surface p-4 sm:px-7 sm:py-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h1 id="wallet-heading" className="min-w-0 text-[22px] font-extrabold wrap-anywhere text-foreground">
                  {wallet.name}
                </h1>
                <span
                  className="rounded-full bg-surface-raised px-2.5 py-0.5 text-xs font-bold text-foreground"
                  title={currencyName(wallet.currency)}
                >
                  {wallet.currency}
                </span>
                {archived && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-bold text-muted-foreground">
                    Archived
                  </span>
                )}
              </div>
              <p
                className={cn(
                  "mt-2 text-[36px] leading-none font-extrabold tracking-[-0.03em] tabular-nums sm:text-[44px]",
                  headlineAmountClass(money(balanceToday)),
                  balanceToday < 0 ? "text-expense" : "text-foreground",
                )}
              >
                {money(balanceToday)}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                Balance today · started with {money(wallet.initialBalanceMinor)}
              </p>
              {projectedMinor !== balanceToday && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {money(projectedMinor)} projected after the entries dated later
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!hidden &&
                KIND_PILLS.map((p) => (
                  <LinkButton
                    key={p.kind}
                    variant="secondary"
                    href={`/transactions/new?wallet=${wallet.id}&kind=${p.kind}&returnTo=${encodeURIComponent(pageHref)}`}
                  >
                    <span className={cn("size-2 rounded-full", p.dot)} aria-hidden="true" />
                    {p.label}
                  </LinkButton>
                ))}
              <WalletMenu
                walletId={wallet.id}
                walletName={wallet.name}
                archived={archived}
                canDelete={wallet.transactionCount === 0}
                recurringCount={wallet.transactionCount === 0 ? await countRecurringForWallet(user.id, wallet.id) : 0}
                reconcileHref={hidden ? undefined : reconcileHref}
              />
            </div>
          </div>

          {reconcileOpen && reconcileData && (
            <ReconcileForm
              action={reconcileWalletAction.bind(null, wallet.id)}
              walletId={wallet.id}
              walletName={wallet.name}
              currency={wallet.currency}
              today={today}
              initialBalanceMinor={reconcileData.initialBalanceMinor}
              closings={reconcileData.closings}
              closeHref={pageHref}
              month={month}
              walletHref={self}
            />
          )}

          {archived && (
            <p className="rounded-2xl bg-surface-muted px-4 py-3 text-sm text-muted-foreground">
              This wallet is archived: it&apos;s hidden from the Overview and the pickers and can&apos;t take new
              entries. Unarchive it from the ⋯ menu to use it again.
            </p>
          )}
          {!archived && wallet.groupArchived && (
            <p className="rounded-2xl bg-surface-muted px-4 py-3 text-sm text-muted-foreground">
              This wallet&apos;s group “{wallet.groupName}” is archived, so the wallet is hidden from the Overview and the
              pickers. Unarchive the group under “Archived groups” on the{" "}
              <Link href="/wallets" className="font-semibold text-foreground underline">
                Wallets
              </Link>{" "}
              page to use it again.
            </p>
          )}

          <div className="flex flex-col gap-3 border-t border-surface-muted pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 className="text-sm font-semibold text-muted-foreground">Balance through {formatMonth(month)}</h2>
              <MonthSwitcher month={month} maxMonth={maxMonth} basePath={self} />
            </div>
            <WalletMonthChart
              walletName={wallet.name}
              month={month}
              currency={wallet.currency}
              data={data}
              isCurrentMonth={isCurrentMonth}
            />
          </div>
        </section>

        <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
          <InsightCard
            title={isCurrentMonth ? "In this month" : `In during ${name}`}
            value={money(data.inMinor)}
            tone={data.inMinor > 0 ? "income" : "default"}
          />
          <InsightCard title={isCurrentMonth ? "Out this month" : `Out during ${name}`} value={money(data.outMinor)} />
          <InsightCard
            title={isCurrentMonth ? "Started the month at" : `Started ${name} at`}
            value={money(data.openingMinor)}
            sub={
              sinceStart === 0
                ? isCurrentMonth
                  ? "No change so far"
                  : "No change over the month"
                : `${sinceStart > 0 ? "Up" : "Down"} ${money(Math.abs(sinceStart))} ${isCurrentMonth ? "since" : "over the month"}`
            }
          />
          <InsightCard
            title="Entries"
            value={String(data.entryCount)}
            sub={`${isCurrentMonth ? "this month" : `in ${name}`} · ${data.totalEntryCount} in total`}
          />
        </div>

        <section aria-labelledby="wallet-entries" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1">
            <h2 id="wallet-entries" data-list-heading="" tabIndex={-1} className="text-[15px] font-bold text-foreground">
              Entries in {formatMonth(month)}
            </h2>
            <Link href={transactionsHref} className="text-[13px] font-semibold text-accent-hover hover:underline">
              Open in Transactions
            </Link>
          </div>
          {items.length === 0 ? (
            <p className="rounded-[18px] border border-border bg-surface px-4 py-8 text-center text-sm text-muted-foreground">
              {hidden
                ? `No entries in ${formatMonth(month)}.`
                : `No entries in ${formatMonth(month)}. Add one with the buttons above.`}
            </p>
          ) : (
            <InlineEditProvider
              userId={user.id}
              wallets={walletOptions}
              categories={categoryOptions}
              tags={await tagOptions(user.id)}
              today={today}
              timeZone={user.timeZone}
              returnTo={pageHref}
            >
              <DayList
                items={items}
                today={today}
                returnTo={pageHref}
                showWallet={false}
                aside={(date) => walletDayAside(date, closingByDate, projectedByDate, wallet.currency)}
              />
            </InlineEditProvider>
          )}
          {total > items.length && (
            <p className="px-1 text-sm text-muted-foreground">
              Showing the latest {items.length} of {total} entries in {formatMonth(month)}.{" "}
              <Link href={transactionsHref} className="font-semibold text-accent-hover hover:underline">
                See them all in Transactions
              </Link>
            </p>
          )}
        </section>
      </div>
    </>
  );
}
