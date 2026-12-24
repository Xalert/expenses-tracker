import type { AxisTick } from "@/lib/chart-scale";
import { cn } from "@/lib/cn";

/**
 * The labels under a month chart (`axisTicks`): the first and last day's at the edges, the others centred under their
 * day's column but never past an edge ("2 Dec · today" is wider than the room left of it). `aria-hidden`: each chart has
 * its own text alternative.
 */
export function ChartAxis({ ticks, days, className }: { ticks: AxisTick[]; days: number; className?: string }) {
  return (
    <div className={cn("@container relative h-4 text-[11px] text-muted-foreground", className)} aria-hidden="true">
      {ticks.map(({ day, label }) => {
        const centre = ((day - 0.5) / days) * 100;
        const style =
          day === 1
            ? { left: 0 }
            : day === days
              ? { right: 0 }
              : // A cqw is a hundredth of the chart's width, a % here one of the label's own.
                { left: `${centre}%`, transform: `translateX(clamp(${-centre}cqw, -50%, ${100 - centre}cqw - 100%))` };
        return (
          <span key={day} className="absolute top-0 whitespace-nowrap tabular-nums" style={style}>
            {label}
          </span>
        );
      })}
    </div>
  );
}
