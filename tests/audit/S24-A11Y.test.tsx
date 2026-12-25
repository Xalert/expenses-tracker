// Audit proofs (sweep of 2026-12-24, area A11Y: contrast and structure, found with axe over every page).
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NotFoundInApp from "@/app/(app)/not-found";
import NotFound from "@/app/not-found";
import { CalendarPanel } from "@/components/ui/date-picker";
import { MonthGrid } from "@/components/ui/month-grid";

const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ file: f.split(path.sep).join("/"), text: readFileSync(path.join("src", f), "utf8") }));

describe("A11Y", () => {
  it("A11Y-2: no text is a see-through muted colour, which is too pale to read (2.5:1; WCAG AA asks for 4.5:1)", () => {
    // The days of the neighbouring months in the calendar, which can be chosen, and the months to come in Reports.
    const pale = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/(?<!placeholder:)\btext-muted-foreground\/\d+/g)].map((m) => `${file}: ${m[0]}`),
    );
    expect(pale).toEqual([]);
  });

  it("A11Y-3: today and the current month have one text colour, the accent", () => {
    // `cn()` only joins class names, so of "text-foreground" and "text-accent" on one button the stylesheet's order decides.
    const calendar = <CalendarPanel value="2026-12-10" today="2026-12-24" allowEmpty={false} onPick={() => {}} />;
    const months = <MonthGrid value="2026-10" thisMonth="2026-12" onSelect={() => {}} />;
    for (const panel of [calendar, months]) {
      const today = /<button\b[^>]*aria-current="date"[^>]*>/.exec(renderToStaticMarkup(panel))![0];
      expect(today.match(/(?<=[ "])text-(?!sm|xs)[\w-]+/g)).toEqual(["text-accent-hover"]);
    }
  });

  it("A11Y-4: the not-found page brings no second <main> inside the app, and one elsewhere", () => {
    expect(renderToStaticMarkup(<NotFoundInApp />)).not.toContain("<main");
    expect(renderToStaticMarkup(<NotFound />).match(/<main/g)).toHaveLength(1);
  });
});
