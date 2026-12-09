// Audit LIVE2: the entry form without JavaScript, and the pills' look. `renderToStaticMarkup` is what a browser without
// scripts gets: the server render. A refused no-JS save is that render with the action's result as the first state, so
// `useActionState` is mocked to hand a given result to a given action; `useSyncExternalStore` takes the server snapshot
// (not hydrated) unless a test sets `hydration.client`.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FormState } from "@/lib/form";

const hydration = vi.hoisted(() => ({ client: false }));
const results = vi.hoisted(() => new Map<unknown, unknown>());
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: <T,>(subscribe: () => () => void, client: () => T, server?: () => T) =>
      hydration.client || !server ? client() : server(),
    useActionState: <S,>(action: unknown, initial: S) => [(results.get(action) as S | undefined) ?? initial, () => {}, false],
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {} }) }));

import { kindSwitchHrefs } from "@/app/(app)/transactions/form-options";
import { RecurringForm } from "@/components/recurring/recurring-form";
import { EntryForm, type CategoryOption, type WalletOption } from "@/components/transactions/entry-form";
import { DatePicker, PillPicker } from "@/components/ui";

afterEach(() => {
  results.clear();
  hydration.client = false;
});

const wallets: WalletOption[] = [
  { id: 1, name: "Bank", currency: "EUR", archived: false },
  { id: 2, name: "Cash", currency: "USD", archived: false },
  { id: 3, name: "Yen", currency: "JPY", archived: false },
];
const categories: CategoryOption[] = [
  { id: 11, name: "Food", kind: "expense" },
  { id: 12, name: "Rent", kind: "expense" },
  { id: 21, name: "Salary", kind: "income" },
  { id: 22, name: "Gifts", kind: "income" },
];

/** A distinct action per render, so the mocked `useActionState` can hand it a result. */
const action = () => async (state: FormState) => state;

/** The `<input>` tags posting `name` (React orders the attributes as it likes). */
const inputsNamed = (html: string, name: string) =>
  [...html.matchAll(/<input [^>]*>/g)].map((m) => m[0]).filter((tag) => tag.includes(` name="${name}"`));
/** The values of the checked radios named `name`. */
const checked = (html: string, name: string) =>
  inputsNamed(html, name)
    .filter((tag) => tag.includes('type="radio"') && tag.includes(' checked=""'))
    .map((tag) => tag.match(/ value="([^"]*)"/)?.[1]);
const selected = (html: string, name: string) => {
  const select = html.match(new RegExp(`<select[^>]*name="${name}"[^>]*>(.*?)</select>`))?.[1] ?? "";
  return [...select.matchAll(/<option [^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => tag.includes(' selected=""'))
    .map((tag) => tag.match(/ value="([^"]*)"/)?.[1]);
};

describe("LIVE2: a refused save without JavaScript keeps every choice", () => {
  it("LIVE2-2: /transactions/new re-renders with the submitted kind, category, wallet, date, Repeat and text fields", () => {
    const tx = action();
    results.set(tx, {
      fieldErrors: { amount: "Enter a valid amount in USD (up to 2 decimals)." },
      values: {
        kind: "income",
        walletId: "2",
        categoryId: "22",
        amount: "abc",
        date: "2026-11-30",
        note: "kept note",
        tags: "holiday",
        frequency: "monthly",
        interval: "3",
        endDate: "2027-01-31",
      },
    });
    const html = renderToStaticMarkup(
      <EntryForm wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, date: "2026-12-09" }}
        today="2026-12-09" transactionAction={tx} transferAction={action()} returnTo="/transactions" canTransfer
        repeat={{ frequency: "never" }} />,
    );
    expect(checked(html, "kind")).toEqual(["income"]);
    expect(checked(html, "categoryId")).toEqual(["22"]);
    expect(checked(html, "walletId")).toEqual(["2"]);
    // The amount's currency line follows the submitted wallet, as the error does.
    expect(html).toContain("USD · from Cash");
    expect(html).toContain('value="abc"');
    expect(html).toContain('value="kept note"');
    expect(html).toContain('value="holiday"');
    expect(inputsNamed(html, "date").join()).toContain('value="2026-11-30"');
    expect(selected(html, "frequency")).toEqual(["monthly"]);
    expect(inputsNamed(html, "interval").join()).toContain('value="3"');
    expect(inputsNamed(html, "endDate").join()).toContain('value="2027-01-31"');
  });

  it("LIVE2-2: an edit page keeps the newly picked category and wallet, not the stored ones", () => {
    const tx = action();
    results.set(tx, {
      fieldErrors: { amount: "Enter a valid amount in JPY (no decimals)." },
      values: { kind: "expense", walletId: "3", categoryId: "12", amount: "x1", date: "2026-12-01", note: "edited" },
    });
    const html = renderToStaticMarkup(
      <EntryForm wallets={wallets} categories={categories}
        initial={{ kind: "expense", walletId: 1, categoryId: 11, amount: "5.00", date: "2026-11-02", note: "old" }}
        today="2026-12-09" transactionAction={tx} returnTo="/transactions" submitLabel="Save changes" canTransfer={false}
        draftKey="edit-5" />,
    );
    expect(checked(html, "categoryId")).toEqual(["12"]);
    expect(checked(html, "walletId")).toEqual(["3"]);
    expect(inputsNamed(html, "date").join()).toContain('value="2026-12-01"');
    expect(html).toContain('value="edited"');
  });

  it("LIVE2-2: a refused transfer comes back as the transfer form with both wallets and the received amount", () => {
    const tr = action();
    results.set(tr, {
      fieldErrors: { amount: "Enter an amount." },
      values: { kind: "transfer", fromWalletId: "2", toWalletId: "3", amount: "", receivedAmount: "700", date: "2026-12-05", note: "fx" },
    });
    const html = renderToStaticMarkup(
      <EntryForm wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, date: "2026-12-09" }}
        today="2026-12-09" transactionAction={action()} transferAction={tr} returnTo="/transactions" canTransfer />,
    );
    expect(checked(html, "kind")).toEqual(["transfer"]);
    expect(selected(html, "fromWalletId")).toEqual(["2"]);
    expect(selected(html, "toWalletId")).toEqual(["3"]);
    expect(inputsNamed(html, "receivedAmount").join()).toContain('value="700"');
    expect(inputsNamed(html, "date").join()).toContain('value="2026-12-05"');
    expect(html).toContain("Enter an amount.");
  });

  it("LIVE2-2: the repeating entry's edit form follows the submitted wallet and frequency", () => {
    const save = action();
    results.set(save, {
      fieldErrors: { amount: "Enter a whole amount in JPY (no decimals)." },
      values: { walletId: "3", categoryId: "12", amount: "1.5", frequency: "weekly", interval: "2", nextDate: "2026-12-20", endDate: "" },
    });
    const html = renderToStaticMarkup(
      <RecurringForm action={save} kind="expense" today="2026-12-09" wallets={wallets} categories={categories.filter((c) => c.kind === "expense")}
        defaults={{ walletId: 1, categoryId: 11, amount: "5.00", note: "", frequency: "monthly", interval: 1, nextDate: "2026-12-20", endDate: "" }} />,
    );
    expect(checked(html, "walletId")).toEqual(["3"]);
    expect(html).toContain("JPY · from Yen");
    expect(html).toContain(">weeks<");
  });
});

describe("LIVE2: the date without JavaScript", () => {
  const entryForm = (initialDate = "2026-11-20") => (
    <EntryForm wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, date: initialDate }}
      today="2026-12-09" transactionAction={action()} transferAction={action()} returnTo="/transactions" canTransfer
      repeat={{ frequency: "monthly" }} />
  );

  it("LIVE2-3: before hydration the entry form posts its date from one labelled native date input, shown only without scripts", () => {
    const html = renderToStaticMarkup(entryForm());
    const dates = inputsNamed(html, "date");
    expect(dates).toHaveLength(1);
    expect(dates[0]).toContain('type="date"');
    expect(dates[0]).toContain('value="2026-11-20"');
    expect(dates[0]).toContain('aria-label="Date"');
    // Hidden with scripts (no flash before hydration), shown without them.
    expect(dates[0]).toMatch(/class="[^"]*\bhidden!/);
    expect(dates[0]).toMatch(/class="[^"]*\bnoscript:block!/);
    // The Today / Yesterday / Other date pills do nothing without scripts: hidden then.
    for (const label of ["Today", "Yesterday"]) {
      expect(html).toMatch(new RegExp(`<button type="button" aria-pressed="(true|false)" class="[^"]*noscript:hidden![^"]*">${label}</button>`));
    }
    expect(html).toMatch(/<button type="button" class="[^"]*noscript:hidden![^"]*" role="combobox"/);
    // The Repeat end date (shown: the form preselects monthly) has its own native input, empty and optional.
    const ends = inputsNamed(html, "endDate");
    expect(ends).toHaveLength(1);
    expect(ends[0]).toContain('type="date"');
    expect(ends[0]).not.toContain("required");
  });

  it("LIVE2-3: once hydrated the picker posts the date (one hidden input) and the native input is gone", () => {
    hydration.client = true;
    const html = renderToStaticMarkup(entryForm());
    const dates = inputsNamed(html, "date");
    expect(dates).toHaveLength(1);
    expect(dates[0]).toContain('type="hidden"');
    expect(dates[0]).toContain('value="2026-11-20"');
    expect(html).not.toContain('type="date"');
  });

  it("LIVE2-3: every DatePicker has the fallback, with its label, max and error wiring", () => {
    const html = renderToStaticMarkup(
      <>
        <label htmlFor="reconcile-date">As of the end of</label>
        <DatePicker id="reconcile-date" name="date" today="2026-12-09" max="2026-12-09" required defaultValue="2026-12-01" error="Too late." />
      </>,
    );
    const input = inputsNamed(html, "date")[0];
    // Named by the page's <label for>: the native input takes the id, the trigger gets it after hydration.
    expect(input).toContain('id="reconcile-date"');
    expect(input).toContain('max="2026-12-09"');
    expect(input).toContain("required");
    expect(input).toContain('aria-invalid="true"');
    expect(input).toContain('aria-describedby="reconcile-date-error"');
    expect([...html.matchAll(/ id="reconcile-date"/g)]).toHaveLength(1);
  });
});

describe("LIVE2: the kind switch without JavaScript", () => {
  it("LIVE2-4: the entry form offers links to the other kinds, shown only without scripts; the radios are hidden then", () => {
    const html = renderToStaticMarkup(
      <EntryForm wallets={wallets} categories={categories} initial={{ kind: "expense", walletId: 1, date: "2026-12-09" }}
        today="2026-12-09" transactionAction={action()} transferAction={action()} returnTo="/transactions" canTransfer
        kindHrefs={{
          expense: "/transactions/new?kind=expense",
          income: "/transactions/new?kind=income",
          transfer: "/transactions/new?kind=transfer",
        }} />,
    );
    const nav = html.match(/<nav aria-label="Type" class="([^"]*)">(.*?)<\/nav>/);
    expect(nav, "a Type nav").not.toBeNull();
    expect(nav![1].split(" ")).toEqual(expect.arrayContaining(["hidden", "noscript:grid"]));
    expect(nav![2]).toContain('href="/transactions/new?kind=income"');
    expect(nav![2]).toContain('href="/transactions/new?kind=transfer"');
    expect(nav![2]).toMatch(/aria-current="page"[^>]*>Expense</);
    expect(html).toMatch(/<div role="radiogroup" aria-label="Type" class="[^"]*noscript:hidden!/);
  });

  it("LIVE2-4: the links keep the page's other parameters (returnTo only when safe) and drop a Duplicate source", () => {
    const hrefs = kindSwitchHrefs("/transactions/new", {
      kind: "expense",
      wallet: "4",
      repeat: "monthly",
      from: "99",
      returnTo: "/wallets/4?month=2026-11",
    });
    expect(hrefs.income).toBe("/transactions/new?wallet=4&repeat=monthly&kind=income&returnTo=%2Fwallets%2F4%3Fmonth%3D2026-11");
    expect(hrefs.transfer).toContain("kind=transfer");
    expect(hrefs.expense).toBe("/transactions/new?wallet=4&repeat=monthly&kind=expense&returnTo=%2Fwallets%2F4%3Fmonth%3D2026-11");
    const unsafe = kindSwitchHrefs("/transactions/7/edit", { returnTo: "//evil.example" }, ["expense", "income"]);
    expect(unsafe).toEqual({ expense: "/transactions/7/edit?kind=expense", income: "/transactions/7/edit?kind=income" });
  });
});

describe("LIVE2: pills with a long name", () => {
  it("LIVE2-11: a pill has vertical padding and a radius of half its one-line height, not a full radius", () => {
    const html = renderToStaticMarkup(
      <PillPicker id="walletId" name="walletId" aria-label="Wallet" options={[{ value: "1", label: "W".repeat(60) }]} defaultValue="1" />,
    );
    const pill = [...html.matchAll(/<span class="([^"]*)">W{60}<\/span>/g)][0]?.[1].split(" ") ?? [];
    expect(pill).not.toContain("rounded-full");
    // One line: 44px (40px from `sm`) tall, so these radii are exactly the old full rounding; more lines keep them.
    expect(pill).toEqual(expect.arrayContaining(["min-h-11", "sm:min-h-10", "rounded-[22px]", "sm:rounded-[20px]", "py-2"]));
  });
});
