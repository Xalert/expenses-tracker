import { RAMP_BG, type SplitSegment } from "@/lib/category-split";
import { cn } from "@/lib/cn";

/** With more, the gaps and minimum widths leave no room on a phone for the shares, and then not even for themselves. */
const MAX_SEGMENTS = 20;

/**
 * The segmented spending bar of /categories' "Spending split" and the /reports month view: one segment per expense
 * category, largest first, in its ramp colour, 14px tall with 3px gaps. Past `MAX_SEGMENTS` the smallest ones, which
 * have one colour anyway, share the last segment. Decorative (`aria-hidden`): the list next to it carries the same
 * information as text.
 */
export function SplitBar({ segments, className }: { segments: readonly SplitSegment[]; className?: string }) {
  const drawn = segments.slice(0, MAX_SEGMENTS);
  if (segments.length > MAX_SEGMENTS) {
    const last = segments[MAX_SEGMENTS - 1];
    const amountMinor = segments.slice(MAX_SEGMENTS - 1).reduce((sum, s) => sum + s.amountMinor, 0);
    drawn[MAX_SEGMENTS - 1] = { ...last, amountMinor };
  }
  return (
    <div aria-hidden="true" className={cn(className, "flex h-3.5 gap-[3px]")}>
      {drawn.map((s) => (
        <span
          key={s.id}
          className={cn("block min-w-1 rounded-[5px]", RAMP_BG[s.ramp])}
          style={{ flexGrow: s.amountMinor, flexBasis: 0 }}
        />
      ))}
    </div>
  );
}
