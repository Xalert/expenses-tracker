import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChartAxis, DayBars } from "@/components/charts";
import { axisTicks } from "@/lib/chart-scale";

/** A month chart on a phone 320px wide, inside the page's and the card's padding. */
const WIDTH = 254;
/** A label's width at 11px, a little over what Chromium draws ("22" 12px, "1 Dec" 29px, "28 · today" 52px). */
const widthOf = (label: string) => 3 + label.length * 5.3;

/** Where `ChartAxis` draws each label: read from its markup, in px. */
function drawn(length: number, today: number) {
  const ticks = axisTicks("Dec", length, today);
  const html = renderToStaticMarkup(<ChartAxis ticks={ticks} days={length} />);
  const styles = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1]);
  expect(styles).toHaveLength(ticks.length);
  return ticks.map(({ label }, i) => {
    const w = widthOf(label);
    const [, side, at] = /(left|right):([\d.]+)/.exec(styles[i])!;
    let left = side === "left" ? (Number(at) / 100) * WIDTH : WIDTH - w;
    const clamp = /clamp\((-[\d.]+)cqw, -50%, ([\d.]+)cqw - 100%\)/.exec(styles[i]);
    if (clamp) {
      const [min, max] = [(Number(clamp[1]) / 100) * WIDTH, (Number(clamp[2]) / 100) * WIDTH - w];
      left += Math.max(min, Math.min(-w / 2, max));
    }
    return { label, left, right: left + w };
  });
}

describe("month charts on a narrow screen", () => {
  it("CHART-1: on no day of a month do two labels under a chart overlap, or one leave the chart", () => {
    const faults: string[] = [];
    for (const length of [28, 29, 30, 31]) {
      for (let today = 1; today <= length; today++) {
        const labels = drawn(length, today);
        labels.forEach((l, i) => {
          const next = labels[i + 1];
          if (next && next.left < l.right) faults.push(`${today} of ${length}: "${l.label}" and "${next.label}" overlap`);
          if (l.left < -0.01 || l.right > WIDTH + 0.01) faults.push(`${today} of ${length}: "${l.label}" sticks out`);
        });
        // Whatever is dropped, the month and today are named.
        expect(labels.map((l) => l.label).join(" ")).toMatch(/Dec.*today/);
      }
    }
    expect(faults).toEqual([]);
  });

  it("CHART-2: the label of a very large day has no more room than there is up to the chart's edge", () => {
    const days = Array.from({ length: 31 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, value: 10 }));
    for (const { date } of days) {
      const html = renderToStaticMarkup(<DayBars days={days} cap={{ date, label: "Rent" }} ariaLabelFor={() => ""} />);
      const [, offset, room] = /style="(?:left|right):([\d.]+)%;max-width:([\d.]+)%"/.exec(html)!;
      expect(Number(offset) + Number(room), date).toBeLessThanOrEqual(100);
      expect(Number(room), date).toBeGreaterThan(50);
    }
  });
});
