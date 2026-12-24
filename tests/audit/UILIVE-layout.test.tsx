// Audit UILIVE: layout findings from the browser sweep, pinned as classes / markup (the test setup has no DOM and no
// layout engine; the real proof is the browser run at 320-414px against a build).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// GroupSwitcher tells "before hydration" from "after" with useSyncExternalStore; the server render always takes the
// server snapshot, so the hydrated render is simulated by returning the client snapshot.
const hydration = vi.hoisted(() => ({ client: false }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: <T,>(subscribe: () => () => void, client: () => T, server?: () => T) =>
      hydration.client || !server ? client() : server(),
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {} }),
  usePathname: () => "/transactions",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/app/(app)/actions", () => ({ selectGroupAction: async () => {} }));

import { GroupSwitcher } from "@/components/shell/group-switcher";
import { DayList } from "@/components/transactions/day-list";
import { InlineEditProvider } from "@/components/transactions/inline-edit";
import { MonthLinks } from "@/components/transactions/month-links";
import { PageHeader, PillPicker, headlineAmountClass } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import type { TransactionView } from "@/server/transactions";

const classOf = (html: string, tag: string, marker: string) =>
  [...html.matchAll(new RegExp(`<${tag} [^>]*>`, "g"))].map((m) => m[0]).find((t) => t.includes(marker))?.match(/class="([^"]*)"/)?.[1]?.split(" ") ?? [];

describe("UILIVE: the /transactions month links on a phone", () => {
  it("UILIVE-1: the Months row wraps (with a row gap) instead of widening the page", () => {
    const html = renderToStaticMarkup(
      <MonthLinks
        months={{
          prev: { label: "October 2026", href: "/transactions?month=2026-10" },
          next: { label: "December 2026", href: "/transactions?month=2026-12" },
        }}
        currentHref="/transactions"
        page={1}
        lastPage={1}
        total={3}
      />,
    );
    const cls = classOf(html, "nav", 'aria-label="Months"');
    expect(cls).toContain("flex-wrap");
    expect(cls.some((c) => c.startsWith("gap-y-"))).toBe(true);
    // The desktop look: one row, ends apart.
    expect(cls).toContain("justify-between");
  });
});

describe("UILIVE: long unbroken names", () => {
  it("UILIVE-2: a pill is never wider than its container and wraps a long unbroken name", () => {
    const long = "W".repeat(60);
    const html = renderToStaticMarkup(
      <PillPicker id="walletId" name="walletId" aria-label="Wallet" options={[{ value: "1", label: long }]} defaultValue="1" />,
    );
    const label = classOf(html, "label", 'class="relative');
    expect(label).toEqual(expect.arrayContaining(["max-w-full", "min-w-0"]));
    const pill = [...html.matchAll(/<span class="([^"]*)">W{60}<\/span>/g)][0]?.[1].split(" ") ?? [];
    expect(pill).toEqual(expect.arrayContaining(["max-w-full", "wrap-anywhere"]));
  });

  it("UILIVE-2: the page header's title and description wrap long unbroken text", () => {
    const html = renderToStaticMarkup(<PageHeader title={"T".repeat(60)} description={`Edit ${"W".repeat(60)}`} />);
    expect(classOf(html, "h1", "")).toContain("wrap-anywhere");
    expect(classOf(html, "p", "")).toContain("wrap-anywhere");
  });
});

describe("UILIVE: the group switcher's no-JS button", () => {
  const render = () =>
    renderToStaticMarkup(
      <GroupSwitcher
        groups={[
          { id: 1, name: "Business" },
          { id: 2, name: "Personal" },
        ]}
        selectedId={null}
      />,
    );

  it("UILIVE-3: is visible before hydration and not rendered (no hidden Tab stop) after it", () => {
    hydration.client = false;
    expect(render()).toMatch(/<button type="submit" class="h-10 rounded-full border[^"]*">Go<\/button>/);
    hydration.client = true;
    try {
      const html = render();
      expect(html).not.toContain(">Go<");
      expect(html).not.toContain("<button");
      expect(html).toContain('id="group-switcher"');
    } finally {
      hydration.client = false;
    }
  });
});

describe("UILIVE: amounts that must not break or overflow", () => {
  const row = (over: Partial<TransactionView>): TransactionView => ({
    id: 1,
    kind: "expense",
    walletId: 2,
    walletName: "Bank",
    currency: "EUR",
    categoryId: 10,
    categoryName: "Housing",
    categoryColor: null,
    amountMinor: 100,
    signedAmountMinor: -100,
    date: "2026-11-01",
    note: null,
    transferId: null,
    counterparty: null,
    recurringId: null,
    tags: [],
    ...over,
  });

  it("UILIVE-5: each signed amount of a day's net is one unbreakable unit; the line wraps between them", () => {
    const totals = [
      { date: "2026-11-01", currency: "EUR", netMinor: -100_000_000_000 },
      { date: "2026-11-01", currency: "JPY", netMinor: 1_234_567 },
      { date: "2026-11-01", currency: "KWD", netMinor: -12_345 },
    ];
    const html = renderToStaticMarkup(
      <InlineEditProvider userId={1} wallets={[]} categories={[]} today="2026-11-09" timeZone={null} returnTo="/transactions">
        <DayList items={[row({})]} totals={totals} today="2026-11-09" returnTo="/transactions" />
      </InlineEditProvider>,
    );
    for (const t of totals) {
      const text = formatMoney(t.netMinor, t.currency, { signed: true });
      expect(html).toContain(`<span class="whitespace-nowrap">${text}</span>`);
    }
    expect(html).toContain("</span> · <span");
  });

  it("UILIVE-5: a headline figure at the 10^13 cap shrinks on a phone and may wrap; a short one keeps its size", () => {
    for (const text of [formatMoney(-(10 ** 13), "EUR"), formatMoney(10 ** 13, "KWD")]) {
      expect(text.length).toBeGreaterThan(16);
      expect(headlineAmountClass(text).split(" ")).toEqual(["wrap-anywhere", "max-sm:text-[26px]"]);
    }
    expect(headlineAmountClass(formatMoney(-123_456, "EUR"))).toBe("wrap-anywhere");
  });
});
