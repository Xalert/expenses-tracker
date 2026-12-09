import Link from "next/link";
import type { ReactNode } from "react";
import { selectGroupAction } from "@/app/(app)/actions";
import { SplitBar } from "@/components/categories/split-bar";
import { ChevronIcon } from "@/components/ui/picker-icons";
import { GroupDot } from "@/components/wallets/group-dot";
import { RAMP_BG, foldSegments, percentLabel, spendingSplit, wholePercents } from "@/lib/category-split";
import { cn } from "@/lib/cn";
import { formatMonth } from "@/lib/dates";
import type { GroupColor } from "@/lib/group-colors";
import { formatMoney } from "@/lib/money";
import type { MonthCategoryRow } from "@/server/reports";

// The /reports month view's two category cards: "Where it went" (the month's expenses by category: a group line, the
// split bar and the ranked rows, the smaller ones folded) and "Income". Server components; every row is a link to the
// filtered Transactions list, and the group pills post `selectGroupAction`, so the whole card works without JavaScript.

const card = "flex min-w-0 flex-col gap-4 rounded-[20px] border border-border bg-surface p-4 sm:px-7 sm:py-6";
const headLink =
  "inline-flex min-h-11 items-center text-[13px] font-semibold text-accent-hover hover:underline sm:min-h-0 " +
  "rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const row =
  "-mx-2 flex min-h-11 items-center gap-3 rounded-[10px] px-2 py-1.5 transition-colors hover:bg-surface-open " +
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

/** One wallet group on the "Where it went" group line: its month's expenses (in the page's currency). */
export type GroupLineItem = { id: number; name: string; color: GroupColor | null; expenseMinor: number; archived: boolean };

/**
 * The columns every row shares, so they line up down the list: a leading mark, the name, then right-aligned the
 * percent, a share bar (from `sm`) and the amount.
 */
function RowColumns({
  lead,
  name,
  percent,
  fraction,
  fillClass,
  amount,
  amountClass,
}: {
  lead: ReactNode;
  name: ReactNode;
  percent: string;
  fraction: number | null;
  fillClass?: string;
  amount: string;
  amountClass?: string;
}) {
  return (
    <>
      <span className="flex w-4 shrink-0 justify-center">{lead}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">{name}</span>
      <span className="w-10 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums">{percent}</span>
      {fraction !== null && (
        <span aria-hidden="true" className="hidden h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-surface-muted sm:block lg:w-24">
          <span className={cn("block h-full rounded-full", fillClass)} style={{ width: `${fraction * 100}%` }} />
        </span>
      )}
      <span className={cn("min-w-[6.5rem] shrink-0 text-right text-sm font-semibold tabular-nums", amountClass ?? "text-foreground")}>
        {amount}
      </span>
    </>
  );
}

function CategoryName({ name, color, archived }: { name: string; color: GroupColor | null; archived: boolean }) {
  return (
    <>
      <GroupDot color={color} />
      <span className="truncate font-semibold text-foreground">{name}</span>
      {archived && <span className="shrink-0 text-xs text-muted-foreground">archived</span>}
    </>
  );
}

/**
 * "Where it went": the month's expenses by category. `groupLine` (null to hide it) lists the wallet groups' shares,
 * each unarchived group a button narrowing the page to it (`returnTo` brings the user back here). `currencyOnly`:
 * only `currency` is counted (no conversion), which the empty line then says.
 */
export function MonthBreakdown({
  month,
  currency,
  rows,
  rowHref,
  categoriesHref,
  currencyOnly,
  groupLine,
  returnTo,
}: {
  month: string;
  currency: string;
  rows: readonly MonthCategoryRow[];
  rowHref(categoryId: number): string;
  categoriesHref: string;
  currencyOnly: boolean;
  groupLine: readonly GroupLineItem[] | null;
  returnTo: string;
}) {
  const money = (minor: number) => formatMoney(minor, currency);
  const byId = new Map(rows.map((r) => [r.categoryId, r]));
  const split = spendingSplit(rows.map((r) => ({ id: r.categoryId, name: r.name, kind: "expense" as const, monthAmountMinor: r.totalMinor })));
  const { shown, rest } = foldSegments(split.segments, 8);

  const segmentRow = (s: (typeof split.segments)[number]) => {
    const r = byId.get(s.id)!;
    const percent = percentLabel(s.percent, s.amountMinor);
    return (
      <li key={s.id}>
        <Link
          href={rowHref(s.id)}
          className={row}
          aria-label={`${r.name}${r.archived ? ", archived" : ""}, ${money(s.amountMinor)}, ${percent} of the month's spending`}
        >
          <RowColumns
            lead={<span aria-hidden="true" className={cn("size-2.5 rounded-[3px]", RAMP_BG[s.ramp])} />}
            name={<CategoryName name={r.name} color={r.color} archived={r.archived} />}
            percent={percent}
            fraction={s.fraction}
            fillClass={RAMP_BG[s.ramp]}
            amount={money(s.amountMinor)}
          />
        </Link>
      </li>
    );
  };

  return (
    <section aria-labelledby="month-breakdown" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 id="month-breakdown" className="text-base font-semibold text-foreground">
          Where it went
        </h2>
        <Link href={categoriesHref} className={headLink}>
          All categories
        </Link>
      </div>

      {groupLine && <GroupLine items={groupLine} currency={currency} returnTo={returnTo} />}

      {split.segments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing spent in {formatMonth(month)}
          {currencyOnly ? ` in ${currency}` : ""}.
        </p>
      ) : (
        <>
          <SplitBar segments={split.segments} />
          <div>
            <ol aria-label="Expenses by category">{shown.map(segmentRow)}</ol>
            {rest && (
              <details className="group">
                <summary
                  className={cn(row, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}
                  aria-label={`${rest.segments.length} more categories, ${money(rest.amountMinor)}, ${percentLabel(rest.percent, rest.amountMinor)} of the month's spending`}
                >
                  <RowColumns
                    lead={<ChevronIcon dir="down" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />}
                    name={<span className="truncate font-semibold text-muted-foreground">{rest.segments.length} more categories</span>}
                    percent={percentLabel(rest.percent, rest.amountMinor)}
                    fraction={rest.fraction}
                    fillClass={RAMP_BG[5]}
                    amount={money(rest.amountMinor)}
                    amountClass="text-muted-foreground"
                  />
                </summary>
                <ol start={shown.length + 1} aria-label="More expenses by category">
                  {rest.segments.map(segmentRow)}
                </ol>
              </details>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** The wallet groups' shares of the month's expenses; unarchived groups narrow the page, archived ones are text. */
function GroupLine({ items, currency, returnTo }: { items: readonly GroupLineItem[]; currency: string; returnTo: string }) {
  // A pill never gets wider than the card: a long name is cut (the button's label has it whole), the amount never.
  const pill =
    "inline-flex h-11 max-w-full items-center gap-2 rounded-full border border-border bg-transparent px-3.5 text-[13px] text-foreground " +
    "transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-9";
  return (
    <ul aria-label="Spending by wallet group" className="flex flex-wrap items-center gap-2">
      {items.map((g) => {
        const amount = formatMoney(g.expenseMinor, currency);
        return (
          <li key={g.id} className="max-w-full min-w-0">
            {g.archived ? (
              <span className="inline-flex h-11 max-w-full items-center gap-2 px-1 text-[13px] text-muted-foreground sm:h-9">
                <GroupDot color={g.color} />
                <span className="min-w-0 truncate" title={g.name}>
                  {g.name} · archived
                </span>
                <span className="shrink-0 tabular-nums">{amount}</span>
              </span>
            ) : (
              <form action={selectGroupAction}>
                <input type="hidden" name="groupId" value={g.id} />
                <input type="hidden" name="returnTo" value={returnTo} />
                <button type="submit" className={pill} aria-label={`Show only ${g.name}, ${amount} spent`}>
                  <GroupDot color={g.color} />
                  <span className="min-w-0 truncate font-semibold">{g.name}</span>
                  <span className={cn("shrink-0 tabular-nums", g.expenseMinor === 0 && "text-muted-foreground")}>{amount}</span>
                </button>
              </form>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** "Income": the month's income by category, largest first, each a link to its entries. */
export function MonthIncome({
  month,
  currency,
  rows,
  rowHref,
}: {
  month: string;
  currency: string;
  rows: readonly MonthCategoryRow[];
  rowHref(categoryId: number): string;
}) {
  const money = (minor: number) => formatMoney(minor, currency);
  const total = rows.reduce((s, r) => s + r.totalMinor, 0);
  const percents = wholePercents(rows.map((r) => r.totalMinor), total);
  return (
    <section aria-labelledby="month-income" className={card}>
      <h2 id="month-income" className="text-base font-semibold text-foreground">
        Income
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No income in {formatMonth(month)}.</p>
      ) : (
        <ol aria-label="Income by category">
          {rows.map((r, i) => {
            const percent = percentLabel(percents[i], r.totalMinor);
            return (
              <li key={r.categoryId}>
                <Link
                  href={rowHref(r.categoryId)}
                  className={row}
                  aria-label={`${r.name}${r.archived ? ", archived" : ""}, ${money(r.totalMinor)}, ${percent} of the month's income`}
                >
                  <RowColumns
                    lead={<span aria-hidden="true" className="size-2.5 rounded-full bg-income" />}
                    name={<CategoryName name={r.name} color={r.color} archived={r.archived} />}
                    percent={percent}
                    fraction={null}
                    amount={money(r.totalMinor)}
                    amountClass="text-income"
                  />
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
