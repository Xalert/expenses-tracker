import { LinkButton } from "@/components/ui";
import { ChevronIcon } from "@/components/ui/picker-icons";
import type { NeighbourMonths } from "./list-params";

export type { NeighbourMonths };

/**
 * "‹ October 2026" / "December 2026 ›" under the list, so a month read to its end continues without scrolling back
 * up. Only in a single-month view and only on the last page (or the only one) of a non-empty list. No "‹" link at
 * the first period month. Wraps on a narrow phone instead of widening the page.
 */
export function MonthLinks({
  months,
  page,
  lastPage,
  total,
  currentHref = null,
}: {
  months: NeighbourMonths | null;
  /** "This month" in the middle of the row; null when the list already shows this month. */
  currentHref?: string | null;
  page: number;
  lastPage: number;
  total: number;
}) {
  if (!months || total === 0 || page !== lastPage) return null;
  return (
    <nav aria-label="Months" className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {months.prev ? (
        <LinkButton href={months.prev.href} variant="secondary" scroll={false}>
          <ChevronIcon dir="left" className="-ml-1 size-4" />
          {months.prev.label}
        </LinkButton>
      ) : (
        <span />
      )}
      {currentHref && (
        <LinkButton href={currentHref} variant="ghost" scroll={false} title="This month (T)">
          This month
        </LinkButton>
      )}
      <LinkButton href={months.next.href} variant="secondary" scroll={false}>
        {months.next.label}
        <ChevronIcon dir="right" className="-mr-1 size-4" />
      </LinkButton>
    </nav>
  );
}
