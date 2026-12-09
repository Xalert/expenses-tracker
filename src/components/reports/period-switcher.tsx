"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { MonthGrid } from "@/components/ui/month-grid";
import { ChevronIcon } from "@/components/ui/picker-icons";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/cn";
import { FIRST_PERIOD_MONTH, FIRST_PERIOD_YEAR, formatMonth, shiftMonth } from "@/lib/dates";
import type { OverviewView } from "@/lib/overview";
import { reportsHref, reportsMonthHref, type ReportPeriod } from "@/lib/reports";

const arrow =
  "inline-flex size-11 items-center justify-center rounded-[11px] text-muted-foreground transition-colors " +
  "hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

// Link text on the page background takes the link colour (`--accent-hover`): the accent is 4.19:1 on Sand.
const quickLink = "py-1 text-xs font-medium text-accent-hover hover:underline";

export type PeriodSwitcherProps = {
  period: ReportPeriod;
  /** The current month (`YYYY-MM`, from the user's today): no stepping past it, and the grid marks it. */
  maxMonth: string;
  /** Kept on every link only when it came from the URL (else each period picks its own default). */
  currency: string | null;
  view: OverviewView;
};

/**
 * The /reports period control: "‹ 2026 ›" in the year view (the arrows step years, `FIRST_PERIOD_YEAR` to the current year) or
 * "‹ November 2026 ›" in the month view (the arrows step months, not past the current one). The arrows are plain
 * links (44px). The label is a dropdown: a `MonthGrid` (up to the current month) with a "Whole year" button for the
 * year it shows. Quick links beside it are the no-JavaScript way between the views: year view → "This month" (and
 * "This year" for a past year); month view → "All of 2026" (and "This month" for another month).
 * Props are plain data (a server page renders it); every link comes from `reportsHref` / `reportsMonthHref`.
 */
export function PeriodSwitcher({ period, maxMonth, currency, view }: PeriodSwitcherProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const maxYear = maxMonth.slice(0, 4);
  const yearHref = (y: string) => reportsHref(y, currency, maxYear, view);
  const monthHref = (m: string) => reportsMonthHref(m, currency, view);

  let prev: { href: string; label: string } | null;
  let next: { href: string; label: string } | null;
  let label: string;
  const quick: { href: string; label: string }[] = [];
  if (period.kind === "year") {
    const p = String(Number(period.year) - 1);
    const n = String(Number(period.year) + 1);
    prev = p >= FIRST_PERIOD_YEAR ? { href: yearHref(p), label: `Previous year, ${p}` } : null;
    next = n <= maxYear ? { href: yearHref(n), label: `Next year, ${n}` } : null;
    label = period.year;
    quick.push({ href: monthHref(maxMonth), label: "This month" });
    if (period.year !== maxYear) quick.push({ href: yearHref(maxYear), label: "This year" });
  } else {
    const p = shiftMonth(period.month, -1);
    const n = shiftMonth(period.month, 1);
    prev = p >= FIRST_PERIOD_MONTH ? { href: monthHref(p), label: `Previous month, ${formatMonth(p)}` } : null;
    next = n <= maxMonth ? { href: monthHref(n), label: `Next month, ${formatMonth(n)}` } : null;
    label = formatMonth(period.month);
    const year = period.month.slice(0, 4);
    quick.push({ href: yearHref(year), label: `All of ${year}` });
    if (period.month !== maxMonth) quick.push({ href: monthHref(maxMonth), label: "This month" });
  }

  return (
    <nav aria-label="Period" className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {quick.map((q) => (
        <Link key={q.label} href={q.href} scroll={false} className={quickLink}>
          {q.label}
        </Link>
      ))}
      <div ref={anchor} className="relative">
        <div className="flex items-center rounded-xl border border-border bg-surface shadow-xs">
          {prev ? (
            <Link href={prev.href} className={arrow} aria-label={prev.label} scroll={false}>
              <ChevronIcon dir="left" />
            </Link>
          ) : (
            <span className={cn(arrow, "pointer-events-none opacity-40")} aria-hidden="true">
              <ChevronIcon dir="left" />
            </span>
          )}
          <button
            ref={trigger}
            type="button"
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-[11px] px-2.5 text-sm font-semibold text-foreground tabular-nums transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`${label}, choose a period`}
            onClick={() => setOpen((o) => !o)}
          >
            {/* Named by aria-label: a visually hidden ", choose a period" span read as "2026 , choose a period" in Chrome. */}
            <span>{label}</span>
            <ChevronIcon dir="down" className="size-3.5 text-muted-foreground" />
          </button>
          {next ? (
            <Link href={next.href} className={arrow} aria-label={next.label} scroll={false}>
              <ChevronIcon dir="right" />
            </Link>
          ) : (
            <span className={cn(arrow, "pointer-events-none opacity-40")} aria-hidden="true">
              <ChevronIcon dir="right" />
            </span>
          )}
        </div>
        <Popover
          open={open}
          onClose={() => setOpen(false)}
          anchor={anchor}
          trigger={trigger}
          align="end"
          role="dialog"
          aria-label="Choose a period"
          className="w-64"
        >
          <PeriodPicker
            period={period}
            maxMonth={maxMonth}
            monthHref={monthHref}
            yearHref={yearHref}
            onDone={() => setOpen(false)}
          />
        </Popover>
      </div>
    </nav>
  );
}

/** Mounted only while the popover is open, so the closed switcher renders without an app router (static tests). */
function PeriodPicker({
  period,
  maxMonth,
  monthHref,
  yearHref,
  onDone,
}: {
  period: ReportPeriod;
  maxMonth: string;
  monthHref: (month: string) => string;
  yearHref: (year: string) => string;
  onDone: () => void;
}) {
  const router = useRouter();
  const go = (href: string, same: boolean) => {
    onDone();
    if (!same) router.push(href, { scroll: false });
  };
  return (
    <MonthGrid
      value={period.kind === "month" ? period.month : null}
      thisMonth={maxMonth}
      maxMonth={maxMonth}
      focusMonth={period.kind === "month" ? period.month : `${period.year}-01`}
      autoFocus
      yearAction={{
        label: "Whole year",
        isPressed: (year) => period.kind === "year" && period.year === year,
        onSelect: (year) => go(yearHref(year), period.kind === "year" && period.year === year),
      }}
      onSelect={(m) => go(monthHref(m), period.kind === "month" && period.month === m)}
    />
  );
}
