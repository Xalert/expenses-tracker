import { RAMP_BG, type SplitSegment } from "@/lib/category-split";
import { cn } from "@/lib/cn";

/**
 * The segmented spending bar of /categories' "Spending split" and the /reports month view: one segment per expense
 * category, largest first, in its ramp colour, 14px tall with 3px gaps. Decorative (`aria-hidden`): the list next to
 * it carries the same information as text.
 */
export function SplitBar({ segments, className }: { segments: readonly SplitSegment[]; className?: string }) {
  return (
    <div aria-hidden="true" className={cn(className, "flex h-3.5 gap-[3px]")}>
      {segments.map((s) => (
        <span
          key={s.id}
          className={cn("block min-w-1 rounded-[5px]", RAMP_BG[s.ramp])}
          style={{ flexGrow: s.amountMinor, flexBasis: 0 }}
        />
      ))}
    </div>
  );
}
