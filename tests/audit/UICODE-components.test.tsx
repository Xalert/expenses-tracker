// Audit UICODE: component-level findings, rendered to HTML (the test setup has no DOM).
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, back: () => {} }) }));

import { FilterChips } from "@/components/transactions/filter-chips";
import { parseListParams } from "@/components/transactions/list-params";
import { convertMinor } from "@/lib/fx";
import { formatMoney } from "@/lib/money";
import { EntryForm } from "@/components/transactions/entry-form";
import { RecurringForm } from "@/components/recurring/recurring-form";
import { NoScriptFilters } from "@/components/transactions/no-script-filters";
import { resolveWalletFilter } from "@/app/(app)/transactions/form-options";
import { createWalletGroup } from "@/server/wallet-groups";
import { archiveWallet, createWallet, listWallets } from "@/server/wallets";
import type { DB } from "@/db";
import { makeUser, useFreshDb } from "../helpers";

describe("UICODE: FilterChips with a wallet filter outside the offered wallets", () => {
  // In a hook, not the test body: the database's start-up must not count against the test's timeout (REVIEW-5).
  let db: DB;
  beforeEach(async () => {
    db = await useFreshDb();
  });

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
    // An id the chip cannot name reads like the category / tag chips do.
    expect(html).toContain('<span class="truncate">Unknown wallet</span>');
  });

  it("UICODE-3: the filtered wallet of another group, added to the options by the page, shows its name and is selected", () => {
    const html = renderToStaticMarkup(
      <FilterChips
        params={parseListParams({ wallet: "9" })}
        thisMonth="2026-12"
        wallets={[
          { id: 2, name: "Cash", currency: "EUR", archived: false },
          { id: 9, name: "Brokerage", currency: "USD", archived: true },
        ]}
        categories={[]}
        exportHref={null}
        showClear
      />,
    );
    expect(html).toContain('<span class="sr-only">Wallet: </span><span class="truncate">Brokerage</span>');
  });

  it("UICODE-3: the no-script form keeps a wallet filter it cannot name when another filter is applied", () => {
    const html = renderToStaticMarkup(
      <NoScriptFilters
        params={parseListParams({ wallet: "9" })}
        thisMonth="2026-12"
        wallets={[{ id: 2, name: "Cash", currency: "EUR", archived: false }]}
        categories={[]}
      />,
    );
    expect(html).toMatch(/<option value="9" selected="">Unknown wallet<\/option>/);
  });

  it("UICODE-3: the page resolves ?wallet= across all the user's wallets (another group, archived), not another user's", async () => {
    const alice = await makeUser(db, "alice@example.com");
    const bob = await makeUser(db, "bob@example.com");
    const home = await createWallet(alice.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    const away = await createWallet(alice.id, { name: "Brokerage", currency: "USD", initialBalanceMinor: 0 });
    const group = await createWalletGroup(alice.id, { name: "Investing", walletIds: [away.id] });
    await archiveWallet(alice.id, away.id);
    const bobs = await createWallet(bob.id, { name: "Bob's", currency: "EUR", initialBalanceMinor: 0 });
    const groupWallets = await listWallets(alice.id, { includeArchived: true, groupId: home.groupId });
    expect(groupWallets.map((w) => w.id)).toEqual([home.id]);

    const found = await resolveWalletFilter(alice.id, away.id, groupWallets);
    expect(found).toMatchObject({ id: away.id, name: "Brokerage", currency: "USD", groupId: group.id });
    expect(found?.archivedAt).not.toBeNull();
    expect((await resolveWalletFilter(alice.id, home.id, groupWallets))?.id).toBe(home.id);
    expect(await resolveWalletFilter(alice.id, bobs.id, groupWallets)).toBeUndefined();
    expect(await resolveWalletFilter(alice.id, 999, groupWallets)).toBeUndefined();
    expect(await resolveWalletFilter(alice.id, undefined, groupWallets)).toBeUndefined();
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
  // The floating Add button (or N) opens @modal/(.)transactions/new over any page; the layout renders the page before
  // the modal slot, so a dialog id equal to one of the page's would make the dialog's labels and aria references
  // resolve to the page's field behind the scrim. The dialog's EntryForm prefixes its ids ("add-").
  const wallets = [
    { id: 1, name: "Cash", currency: "EUR", archived: false },
    { id: 2, name: "Bank", currency: "USD", archived: false },
  ];
  const categories = [{ id: 10, name: "Food", kind: "expense" as const }];
  const noop = async () => ({});
  const pages = {
    "/transactions/<id>/edit": (
      <EntryForm wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, categoryId: 10, amount: "5.00", date: "2026-12-01" }}
        today="2026-12-09" transactionAction={noop} returnTo="/transactions" submitLabel="Save changes" canTransfer={false} draftKey="edit-5" />
    ),
    "/transactions/transfers/<id>/edit": (
      <EntryForm wallets={wallets} categories={categories} initial={{ kind: "transfer", fromWalletId: 1, toWalletId: 2, amount: "5.00", receivedAmount: "6.00", date: "2026-12-01" }}
        today="2026-12-09" transferAction={noop} returnTo="/transactions" submitLabel="Save changes" canTransfer draftKey="transfer-5" />
    ),
    "/recurring/<id>/edit": (
      <RecurringForm action={noop} kind="expense" today="2026-12-09" wallets={wallets} categories={categories}
        defaults={{ walletId: 1, categoryId: 10, amount: "5.00", note: "", frequency: "monthly", interval: 1, nextDate: "2026-12-20", endDate: "" }} />
    ),
  };
  const dialogs = {
    expense: (
      <EntryForm variant="dialog" wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, date: "2026-12-09" }}
        today="2026-12-09" transactionAction={noop} transferAction={noop} returnTo="/" canTransfer draftKey="new" repeat={{ frequency: "monthly" }} />
    ),
    transfer: (
      <EntryForm variant="dialog" wallets={wallets} categories={categories} initial={{ kind: "transfer", fromWalletId: 1, toWalletId: 2, date: "2026-12-09" }}
        today="2026-12-09" transactionAction={noop} transferAction={noop} returnTo="/" canTransfer draftKey="new" />
    ),
  };

  for (const [path, page] of Object.entries(pages)) {
    for (const [kind, dialog] of Object.entries(dialogs)) {
      it(`UICODE-5: ${path} and the Add dialog (${kind}) share no element ids`, () => {
        const html = renderToStaticMarkup(
          <>
            <main>{page}</main>
            <div role="dialog">{dialog}</div>
          </>,
        );
        const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
        const dupes = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
        expect(dupes).toEqual([]);
      });
    }
  }

  it("UICODE-5: every id and id reference inside the dialog carries the prefix", () => {
    for (const dialog of Object.values(dialogs)) {
      const html = renderToStaticMarkup(dialog);
      const refs = [...html.matchAll(/ (?:id|for|aria-labelledby|aria-describedby|aria-controls)="([^"]+)"/g)]
        .flatMap((m) => m[1].split(" "))
        // useId() ids (the form, popovers) are unique by construction.
        .filter((id) => !id.startsWith("_") && !id.startsWith("«") && !id.startsWith(":"));
      expect(refs.length).toBeGreaterThan(0);
      expect(refs.filter((id) => !id.startsWith("add-"))).toEqual([]);
    }
  });
});
