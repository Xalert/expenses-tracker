// Audit LIVE2: the second browser pass's findings outside the entry form, pinned as classes / markup (the test setup
// has no DOM and no layout engine; the real proof is the browser run at 320-1440px against a build).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const TODAY = "2026-11-25";
const session = vi.hoisted(() => ({ userId: 0 }));
vi.mock("@/lib/auth", () => {
  const user = async () => ({ id: session.userId, timeZone: "Europe/Berlin", displayName: "Alice" });
  return { requireUser: user, getCurrentUser: user };
});
// The wallets page with "All" selected: the real groups of the user, none selected.
vi.mock("@/lib/group-scope", async () => {
  const { listWalletGroups } = await import("@/server/wallet-groups");
  return {
    getGroupScope: async () => {
      const all = await listWalletGroups(session.userId);
      return {
        groups: all.filter((g) => g.archivedAt === null),
        archivedGroups: all.filter((g) => g.archivedAt !== null),
        selected: null,
      };
    },
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/wallets",
  useSearchParams: () => new URLSearchParams(""),
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("@/app/(app)/actions", () => ({ selectGroupAction: async () => {} }));

import RecurringPage from "@/app/(app)/recurring/page";
import WalletsPage from "@/app/(app)/wallets/page";
import { PeriodSwitcher } from "@/components/reports/period-switcher";
import { MonthSwitcher } from "@/components/dashboard/month-switcher";
import { focusSwitcherAfterChange, noteSwitcherChange } from "@/components/shell/group-switcher";
import { Badge, CardHeader, EmptyState, InsightCard, Label } from "@/components/ui";
import { ActionButton } from "@/components/wallets/action-button";
import { WalletTile } from "@/components/wallets/wallet-cards";
import { formatMoney } from "@/lib/money";
import { createRecurringEntry } from "@/server/recurring";
import { createWalletGroup } from "@/server/wallet-groups";
import { createWallet, type WalletWithBalance } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const openTags = (html: string, tag: string) => [...html.matchAll(new RegExp(`<${tag}[ >][^>]*>?`, "g"))].map((m) => m[0]);
const classOf = (html: string, tag: string, marker: string) =>
  openTags(html, tag)
    .find((t) => t.includes(marker))
    ?.match(/class="([^"]*)"/)?.[1]
    ?.split(" ") ?? [];
/** The class list of the element whose text content is exactly `text` (its innermost wrapper). */
const classAround = (html: string, text: string) =>
  html.match(new RegExp(`<[a-z0-9]+ [^>]*class="([^"]*)"[^>]*>${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}<`))?.[1]?.split(" ") ?? [];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  vi.stubEnv("EXCHANGE_RATES", "false");
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("LIVE2: the group switcher keeps keyboard focus", () => {
  const fakeDoc = (activeIsBody: boolean) => {
    const body = { tag: "body" };
    const other = { tag: "a" };
    return { body, activeElement: activeIsBody ? body : other };
  };

  it("LIVE2-5: focus returns to the remounted select after a change made in it, once, and never on a plain load", () => {
    const focus = vi.fn();
    const select = { focus };
    // A page load or a navigation that did not come from the switcher: focus is not grabbed.
    expect(focusSwitcherAfterChange(select, fakeDoc(true), "")).toBe(false);
    expect(focusSwitcherAfterChange(select, fakeDoc(true), "2")).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    // A change (keyboard or mouse) to group 2 submits and remounts the select once the page shows group 2; focus
    // fell to <body>: it goes back to the select.
    noteSwitcherChange("2");
    expect(focusSwitcherAfterChange(select, fakeDoc(true), "2")).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
    // One-shot: the next render does not take focus again.
    expect(focusSwitcherAfterChange(select, fakeDoc(true), "2")).toBe(false);
    // A group change from elsewhere (the /reports group pills) does not pull focus to the switcher.
    noteSwitcherChange("");
    expect(focusSwitcherAfterChange(select, fakeDoc(true), "3")).toBe(false);
    // If the user has moved on to another control meanwhile, focus stays there.
    noteSwitcherChange("2");
    expect(focusSwitcherAfterChange(select, fakeDoc(false), "2")).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe("LIVE2: long unbroken names on a phone", () => {
  let alice: Awaited<ReturnType<typeof makeUser>>;
  beforeEach(async () => {
    const db = await useFreshDb();
    alice = await makeUser(db, "alice@example.com");
    session.userId = alice.id;
  });

  it("LIVE2-6: a group's section heading on /wallets wraps a 40-character name without spaces (and the family)", async () => {
    const name = "G".repeat(40);
    const group = await createWalletGroup(alice.id, { name });
    await createWallet(alice.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0, groupId: group.id });
    const html = renderToStaticMarkup(await WalletsPage());
    const heading = classOf(html, "h2", `id="wallets-group-${group.id}"`);
    expect(heading).toContain("min-w-0");
    expect(classAround(html, name)).toContain("wrap-anywhere");

    // The rest of the family, found with the edge account at 320 / 375 px: a form label naming the thing
    // ("Name of “GGG…”", "Monthly budget for “CCC…”"), a card header's title and description ("Signed in as <name>."),
    // the empty state's title and description ("… in GGG…"), the Overview's small h1 ("December 2026 · EUR · GGG…")
    // wrap; the group panel's "Archive GGG…" button and the /reports group pills cut the name, never the amount.
    expect(classAround(renderToStaticMarkup(<Label htmlFor="x">{`Name of “${name}”`}</Label>), `Name of “${name}”`)).toContain(
      "wrap-anywhere",
    );
    const header = renderToStaticMarkup(<CardHeader title={name} description={`Signed in as ${name}.`} />);
    expect(classAround(header, name)).toContain("wrap-anywhere");
    expect(classAround(header, `Signed in as ${name}.`)).toContain("wrap-anywhere");
    const empty = renderToStaticMarkup(<EmptyState title={name} description={`Nothing in ${name}.`} />);
    expect(classAround(empty, name)).toContain("wrap-anywhere");
    expect(classAround(empty, `Nothing in ${name}.`)).toContain("wrap-anywhere");
    const archive = renderToStaticMarkup(
      <ActionButton action={async () => ({})} label={`Archive ${name}`} buttonClassName="max-w-full" />,
    );
    expect(classAround(archive, `Archive ${name}`)).toContain("truncate");
    expect(classOf(archive, "button", "")).toContain("max-w-full");
  });

  it("LIVE2-7: a rule's summary line on /recurring wraps a 60-character wallet name", async () => {
    const walletName = "X".repeat(60);
    const wallet = await createWallet(alice.id, { name: walletName, currency: "EUR", initialBalanceMinor: 0 });
    await createRecurringEntry(
      alice.id,
      { walletId: wallet.id, kind: "expense", categoryId: alice.cat("Housing"), amountMinor: 100, date: TODAY },
      { frequency: "monthly" },
      TODAY,
    );
    const html = renderToStaticMarkup(await RecurringPage());
    const summary = html.match(/<p class="([^"]*)">Every month on the 25th · X{60}<\/p>/)?.[1].split(" ") ?? [];
    expect(summary).toContain("wrap-anywhere");
  });
});

describe("LIVE2: stat-card figures are never cut", () => {
  const valueClass = (html: string) => classOf(html, "p", "tabular-nums");

  it("LIVE2-8: a stat-card or wallet-card figure shrinks to fit and may wrap, never an ellipsis; a text value has a title", () => {
    // InsightCard (the Overview's Net / Pace, a wallet page's In / Out / Started at, /reports' Income / Expenses / Net).
    for (const value of ["+lei 29,463.80", "€16,112.40", formatMoney(-(10 ** 13), "EUR")]) {
      const html = renderToStaticMarkup(<InsightCard title="Net this month" value={value} tone="income" />);
      const cls = valueClass(html);
      expect(cls).not.toContain("truncate");
      expect(cls).toContain("wrap-anywhere");
      // The size follows the text's estimated width in ems against the card's width (`cqi`), never above the old
      // 22px / 26px.
      expect(html).toMatch(/style="--figure-ems:[0-9.]+"/);
      expect(classOf(html, "section", "")).toContain("@container");
    }
    // Longer text, more ems: a long figure gets a smaller size than a short one.
    const ems = (v: string) =>
      Number(renderToStaticMarkup(<InsightCard title="t" value={v} />).match(/--figure-ems:([0-9.]+)/)?.[1]);
    expect(ems("+lei 29,463.80")).toBeGreaterThan(ems("€5,724.99"));

    // A text value (the Overview's "Top category") may keep its ellipsis, but then shows the whole text as a title.
    const name = "Groceries and household supplies";
    const top = renderToStaticMarkup(<InsightCard title="Top category" value={name} truncateValue />);
    expect(valueClass(top)).toContain("truncate");
    expect(top).toContain(`title="${name}"`);

    // A wallet card's balance on /wallets is a money figure too.
    const wallet = {
      id: 1,
      name: "Bank",
      currency: "EUR",
      balanceMinor: 9_007_199_254_740_990,
      laterChangeMinor: 0,
      transactionCount: 3,
    } as unknown as WalletWithBalance;
    const html = renderToStaticMarkup(
      <ul>
        <WalletTile wallet={wallet} month={{ openingMinor: 0, changeMinor: 0, closings: [] }} />
      </ul>,
    );
    const balance = classOf(html, "span", "tabular-nums");
    expect(balance).not.toContain("truncate");
    expect(balance).toContain("wrap-anywhere");
    expect(html).toMatch(/style="--figure-ems:[0-9.]+"/);
  });
});

describe("LIVE2: link text on the page background", () => {
  it("LIVE2-9: the /reports and /categories quick links use the link colour (--accent-hover), not --accent", () => {
    const year = renderToStaticMarkup(
      <PeriodSwitcher period={{ kind: "year", year: "2025" }} maxMonth="2026-11" currency={null} view="all" />,
    );
    const month = renderToStaticMarkup(
      <PeriodSwitcher period={{ kind: "month", month: "2026-10" }} maxMonth="2026-11" currency={null} view="all" />,
    );
    for (const [html, label] of [
      [year, "This month"],
      [year, "This year"],
      [month, "All of 2026"],
      [month, "This month"],
    ]) {
      const cls = classAround(html, label);
      expect(cls, label).toContain("text-accent-hover");
      expect(cls, label).not.toContain("text-accent");
    }
    const categories = renderToStaticMarkup(<MonthSwitcher month="2026-10" maxMonth="2026-11" basePath="/categories" />);
    expect(classAround(categories, "This month")).toContain("text-accent-hover");
    expect(classAround(categories, "This month")).not.toContain("text-accent");

    // The accent badge ("Paused" on /recurring) uses the soft pair's foreground (6.0:1), not the accent (3.8:1).
    const badge = classAround(renderToStaticMarkup(<Badge tone="accent">Paused</Badge>), "Paused");
    expect(badge).toEqual(expect.arrayContaining(["bg-accent-soft", "text-accent-soft-foreground"]));
    expect(badge).not.toContain("text-accent");

    // No other link or text in src/ is drawn in the bare accent colour (4.19:1 on Sand).
    // Allowed: the date picker and the month grid (inside a popover on --surface, 4.68:1), a chart's line (a stroke,
    // not text), and the entry form, whose "New wallet" link is left to the LIVE2-1..4 fix that owns the file.
    const allowed = new Set([
      "src/components/ui/date-picker.tsx",
      "src/components/ui/month-grid.tsx",
      "src/components/charts/running-line.tsx",
      "src/components/transactions/entry-form.tsx",
    ]);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) files.push(p);
      }
    };
    walk("src");
    const offenders = files
      .filter((f) => !allowed.has(f.split(path.sep).join("/")))
      .filter((f) => /(?<![\w:-])text-accent(?![\w-])/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("LIVE2: empty-state heading level", () => {
  it("LIVE2-10: the title is an h2 by default (under the page's h1), h3 on request, with the same classes", () => {
    const h2 = renderToStaticMarkup(<EmptyState title="No wallets yet" description="Create one." />);
    const look = "text-base font-semibold wrap-anywhere text-foreground";
    expect(h2).toContain(`<h2 class="${look}">No wallets yet</h2>`);
    expect(h2).not.toContain("<h3");
    const h3 = renderToStaticMarkup(<EmptyState title="Nothing here" headingLevel={3} />);
    expect(h3).toContain(`<h3 class="${look}">Nothing here</h3>`);
  });
});
