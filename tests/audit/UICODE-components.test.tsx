// Audit UICODE: component-level findings, rendered to HTML (the test setup has no DOM).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, back: () => {} }) }));

import { FilterChips } from "@/components/transactions/filter-chips";
import { parseListParams } from "@/components/transactions/list-params";
import { convertMinor } from "@/lib/fx";
import { formatMoney } from "@/lib/money";
import { EntryForm } from "@/components/transactions/entry-form";

describe("UICODE: FilterChips with a wallet filter outside the offered wallets", () => {
  it("UICODE-3: ?wallet=<a wallet of another group> marks the Wallet chip active, as the list is filtered by it", () => {
    // SPEC "wallet groups": an explicit `wallet` filter wins over the selected group, so the list shows wallet 9's
    // entries; the page passes only the selected group's wallets to the chips (transactions/page.tsx:98, 196).
    const html = renderToStaticMarkup(
      <FilterChips
        params={parseListParams({ wallet: "9" })}
        thisMonth="2026-12"
        wallets={[{ id: 2, name: "Cash", currency: "EUR", archived: false }]}
        categories={[]}
        exportHref={null}
        showClear
      />,
    );
    // The category / tag chips say "Unknown category" for an id they cannot name; the wallet chip says nothing.
    expect(html.includes('<span class="sr-only">Wallet: </span>'), "Wallet chip names the filtered wallet").toBe(true);
  });
});

describe("UICODE: negative zero in converted amounts", () => {
  it("UICODE-4: a tiny negative balance converted to EUR is shown as €0.00, not -€0.00", () => {
    // convertMinor rounds with Math.sign(x) * Math.round(|x|): -0.06 cents → -0 (src/lib/fx.ts:36), and
    // formatMoney(-0) prints a minus (signDisplay "auto"). The Overview shows it as the wallet's "≈" line.
    const table = { date: "2026-12-08", base: "EUR", rates: { KRW: 1500 } };
    const value = convertMinor(-1, "KRW", "EUR", table);
    expect(formatMoney(value!, "EUR")).toBe("€0.00");
  });
});

describe("UICODE: the Add dialog over a full edit page", () => {
  it("UICODE-5: the edit page's form and the Add dialog's form share no element ids", () => {
    // /transactions/<id>/edit renders EntryForm without `idPrefix` (src/app/(app)/transactions/[id]/edit/page.tsx:53);
    // the floating Add button (or N) opens @modal/(.)transactions/new over it, another EntryForm without one. The
    // layout renders the page before the modal slot, so every label / aria reference in the dialog resolves to the
    // page's field behind the scrim.
    const wallets = [{ id: 1, name: "Cash", currency: "EUR", archived: false }];
    const categories = [{ id: 10, name: "Food", kind: "expense" as const }];
    const noop = async () => ({});
    const html = renderToStaticMarkup(
      <>
        <main>
          <EntryForm wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, categoryId: 10, amount: "5.00", date: "2026-12-01" }}
            today="2026-12-09" transactionAction={noop} returnTo="/transactions" submitLabel="Save changes" canTransfer={false} draftKey="edit-5" />
        </main>
        <div role="dialog">
          <EntryForm variant="dialog" wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, date: "2026-12-09" }}
            today="2026-12-09" transactionAction={noop} transferAction={noop} returnTo="/" canTransfer={false} draftKey="new" />
        </div>
      </>,
    );
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    const dupes = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
    expect(dupes).toEqual([]);
  });
});
