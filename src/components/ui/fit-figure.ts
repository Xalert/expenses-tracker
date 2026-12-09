import type { CSSProperties } from "react";

/** Character widths in ems at the figures' style (Plus Jakarta Sans 800, tabular figures, -0.02em), measured in Chrome. */
function charEms(ch: string): number {
  if (ch >= "0" && ch <= "9") return 0.58;
  if (ch === "." || ch === ",") return 0.39;
  if (/\s/.test(ch)) return 0.2; // space, no-break and narrow no-break space
  if (ch === "i" || ch === "l") return 0.25;
  if (/[a-z]/.test(ch)) return /[fjrt]/.test(ch) ? 0.4 : 0.58;
  if (ch === "W" || ch === "M" || ch === "₩") return 1;
  if (/[A-Z]/.test(ch)) return 0.72;
  if (ch === "€") return 0.75;
  return 0.66; // + - − $ £ ¥ and the rest
}

/**
 * The width of a formatted money figure in ems, estimated per character with a 3% margin. Against the real font:
 * "+lei 29,463.17" is 6.70em (estimate 6.93), "€16,112.03" 5.56em (5.73), "KWD 10,000,000,000.000" 12.16em (12.70).
 */
export function figureEms(text: string): number {
  let ems = 0;
  for (const ch of text) ems += charEms(ch);
  return Math.ceil(ems * 1.03 * 100) / 100;
}

/**
 * The inline style that lets a figure size itself to its card: `--figure-ems` for a font-size of
 * `clamp(<floor>, 100cqi / var(--figure-ems), <max>)` on an element inside an `@container` (see `InsightCard`). Ordinary
 * amounts keep the full size; a longer one shrinks to fit on one line, and below the floor it wraps (`wrap-anywhere`).
 * Never an ellipsis: a money figure is never cut.
 */
export function figureStyle(text: string): CSSProperties {
  return { "--figure-ems": figureEms(text) } as CSSProperties;
}
