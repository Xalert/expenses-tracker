import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { figureStyle } from "./fit-figure";

export type InsightCardTone = "default" | "income" | "expense";

const toneClass: Record<InsightCardTone, string> = {
  default: "text-foreground",
  income: "text-income",
  expense: "text-expense",
};

const valueBase = "leading-tight font-extrabold tracking-[-0.02em] tabular-nums";

/**
 * A small figure card: muted title, a large value (coloured by `tone`) and an optional muted line under it.
 *
 * The value is a figure by default and is never cut: it keeps 22px (26px from `sm`) while it fits, shrinks to fit the
 * card's width on one line (`figureStyle`, sized against the card as an `@container`) down to 14px, and below that
 * wraps anywhere. Its line box keeps the full size's height, so cards in a row stay level. A text value (a category
 * name) may pass `truncateValue`: it keeps the full size, ends in an ellipsis when too long and shows the whole text as
 * a tooltip.
 */
export function InsightCard({
  title,
  value,
  sub,
  tone = "default",
  truncateValue = false,
  className,
}: {
  title: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: InsightCardTone;
  /** For a text value: cut with an ellipsis (and a `title`) instead of shrinking. Never for an amount. */
  truncateValue?: boolean;
  className?: string;
}) {
  const text = typeof value === "string" ? value : undefined;
  return (
    <section
      className={cn("@container flex min-w-0 flex-col gap-1.5 rounded-[18px] border border-border bg-surface p-4 sm:p-5", className)}
    >
      <h2 className="text-[13px] font-semibold text-muted-foreground">{title}</h2>
      {truncateValue ? (
        <p title={text} className={cn("truncate text-[22px] sm:text-[26px]", valueBase, toneClass[tone])}>
          {value}
        </p>
      ) : (
        <p
          style={text === undefined ? undefined : figureStyle(text)}
          className={cn(
            "flex min-h-[27.5px] items-end wrap-anywhere sm:min-h-[32.5px]",
            "text-[length:clamp(14px,calc(100cqi/var(--figure-ems,1)),22px)]",
            "sm:text-[length:clamp(14px,calc(100cqi/var(--figure-ems,1)),26px)]",
            valueBase,
            toneClass[tone],
          )}
        >
          {value}
        </p>
      )}
      {sub && <p className="text-[13px] wrap-anywhere text-muted-foreground">{sub}</p>}
    </section>
  );
}
