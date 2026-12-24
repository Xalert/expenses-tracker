// Sweep of 2026-12-24, area FORM: the entry form's defaults (Duplicate, Repeat), its draft, and the reconcile form.
// `renderToStaticMarkup` with `useActionState` mocked to hand out a given result is the page after a save refused
// without JavaScript. What only a browser shows is in e2e/entry-form.spec.ts, under the same finding IDs.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import type { FormState } from "@/lib/form";
import { archiveWallet, createWallet } from "@/server/wallets";
import { createTransaction, listTransactions } from "@/server/transactions";
import { createTransfer } from "@/server/transfers";
import { makeUser, useFreshDb } from "../helpers";

const results = vi.hoisted(() => new Map<unknown, unknown>());
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useActionState: <S,>(action: unknown, initial: S) => [(results.get(action) as S | undefined) ?? initial, () => {}, false],
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }) }));

import { duplicateInitial } from "@/app/(app)/transactions/form-options";
import { sanitizeDraft, saveEntryDraft, takeEntryDraft } from "@/components/transactions/entry-draft";
import { EntryForm, type CategoryOption, type WalletOption } from "@/components/transactions/entry-form";
import { ReconcileForm } from "@/components/wallets/reconcile-form";

const TODAY = "2026-12-24";
const wallets: WalletOption[] = [
  { id: 1, name: "Bank", currency: "EUR", archived: false },
  { id: 2, name: "Cash", currency: "EUR", archived: false },
];
const categories: CategoryOption[] = [
  { id: 11, name: "Food", kind: "expense" },
  { id: 21, name: "Salary", kind: "income" },
];

/** A distinct action per render, so the mocked `useActionState` can hand it a result. */
const action = () => async (state: FormState) => state;
const selected = (html: string, name: string) => {
  const select = html.match(new RegExp(`<select[^>]*name="${name}"[^>]*>(.*?)</select>`))?.[1] ?? "";
  return [...select.matchAll(/<option [^>]*>/g)]
    .map((m) => m[0])
    .find((tag) => tag.includes(' selected=""'))
    ?.match(/ value="([^"]*)"/)?.[1];
};
type Props = Parameters<typeof EntryForm>[0];
const renderForm = (initial: Props["initial"], tx = action(), repeat: Props["repeat"] = { frequency: "never" }) =>
  renderToStaticMarkup(
    <EntryForm wallets={wallets} categories={categories} initial={initial} today={TODAY} transactionAction={tx}
      transferAction={action()} returnTo="/transactions" canTransfer repeat={repeat} />,
  );

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});
afterEach(() => {
  results.clear();
  vi.unstubAllGlobals();
});

describe("FORM: Duplicate", () => {
  it("FORM-12: a copy never offers the amount in another currency than the entry's", async () => {
    const user = await makeUser(db, "alice@example.com");
    const wallet = (name: string, currency: string) => createWallet(user.id, { name, currency, initialBalanceMinor: 0 });
    const bank = await wallet("Bank", "EUR");
    const cash = await wallet("Cash", "EUR");
    const yen = await wallet("Tokyo trip", "JPY");
    const ramen = await createTransaction(user.id, {
      kind: "expense",
      walletId: yen.id,
      categoryId: user.cat("Food"),
      amountMinor: 1_200,
      date: "2026-05-02",
      note: "ramen",
    });
    await createTransfer(user.id, { fromWalletId: yen.id, toWalletId: bank.id, amountMinor: 9_000, receivedAmountMinor: 5_500, date: "2026-05-02" });
    const leg = (await listTransactions(user.id)).items.find((t) => t.kind === "transfer_out")!;
    await archiveWallet(user.id, yen.id);
    const copy = (id: number) =>
      duplicateInitial(user.id, id, TODAY, {
        wallets: [bank, cash].map(({ id, name, currency }) => ({ id, name, currency, archived: false })),
        categories: [{ id: user.cat("Food"), name: "Food", kind: "expense" }],
      });
    // The archived wallet is not preselected (SPEC), so the form falls back to Bank: "1200" there means €1,200.00.
    expect(await copy(ramen.id)).toMatchObject({ walletId: undefined, amount: undefined, note: "ramen" });
    // The same for the ¥9,000 sent; the €55.00 received still are.
    expect(await copy(leg.id)).toMatchObject({ toWalletId: bank.id, amount: undefined, receivedAmount: "55.00" });
  });

  it("FORM-12: a copy of a transfer out of an archived wallet starts with two different wallets", () => {
    // What `duplicateInitial` returns then: no From, and the entry's To (here the form's own default From).
    const html = renderForm({ kind: "transfer", fromWalletId: undefined, toWalletId: 1, amount: "20.00", date: TODAY });
    expect([selected(html, "fromWalletId"), selected(html, "toWalletId")]).toEqual(["2", "1"]);
  });
});

describe("FORM: Repeat", () => {
  const refused = (values: Record<string, string>, repeat?: Props["repeat"]) => {
    const tx = action();
    results.set(tx, {
      fieldErrors: { amount: "Enter an amount greater than zero." },
      values: { kind: "expense", walletId: "1", categoryId: "11", amount: "0", date: "2026-09-24", note: "", tags: "", ...values },
    });
    return renderForm({ kind: "expense", walletId: 1, date: TODAY }, tx, repeat);
  };

  it('FORM-19: with "Every" emptied (saved as every 1) the form still says how many entries saving adds', () => {
    expect(refused({ frequency: "monthly", interval: "1" })).toContain("saving also adds 3 more entries");
    expect(refused({ frequency: "monthly", interval: "" })).toContain("saving also adds 3 more entries");
  });

  it('FORM-13: "Never" chosen on the page of the "New" button of /recurring is still chosen after a refused save', () => {
    expect(selected(refused({ frequency: "never" }, { frequency: "monthly" }), "frequency")).toBe("never");
  });
});

describe('FORM: the draft kept by "Manage categories"', () => {
  /** Saves `posted` as the form would post it, and reads it back as the next form does. */
  function roundTrip(posted: Record<string, string>, stored?: { then: string; now: string }) {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    // `new FormData(form)`: the "form" here is the fields it posts.
    vi.stubGlobal("FormData", class {
      constructor(private readonly fields: Record<string, string>) {}
      get(name: string) {
        return this.fields[name] ?? null;
      }
    });
    const now = Date.now();
    saveEntryDraft("k", "expense", posted as unknown as HTMLFormElement, now, stored?.then);
    const offered = { kinds: ["expense", "income"] as const, walletIds: [1, 2], categories, now, stored: stored?.now };
    return sanitizeDraft(takeEntryDraft("k"), offered)?.values;
  }
  const posted = { amount: "950", walletId: "1", categoryId: "11", date: TODAY, note: "rent", tags: "home" };

  it("FORM-13: Repeat comes back with the rest", () => {
    const repeat = { frequency: "monthly", interval: "2", endDate: "2027-06-30" };
    expect(roundTrip({ ...posted, ...repeat })).toEqual({ ...posted, ...repeat });
    // Never is what the form starts with, or what the "New" button of /recurring replaces.
    expect(roundTrip({ ...posted, frequency: "never" })).toEqual(posted);
    expect(roundTrip({ ...posted, frequency: "hourly", endDate: "soon" })).toEqual(posted);
  });

  it("FORM-14: a note and tags the person cleared come back empty, not as the entry's old ones", () => {
    // On an edit page the form falls back to the stored entry for a field the draft does not hold.
    expect(roundTrip({ ...posted, note: "", tags: "" })).toMatchObject({ note: "", tags: "" });
  });

  it("FORM-10: a draft made on other stored values than the entry has now is dropped", () => {
    expect(roundTrip(posted, { then: '{"amount":"900.00"}', now: '{"amount":"900.00"}' })).toEqual(posted);
    expect(roundTrip(posted, { then: '{"amount":"900.00"}', now: '{"amount":"920.00"}' })).toBeUndefined();
  });
});

describe("FORM: Reconcile balance", () => {
  it("FORM-11: the balance can be made negative with a decimal keyboard that has no minus key", () => {
    const html = renderToStaticMarkup(
      <ReconcileForm action={action()} walletId={1} walletName="Card" currency="EUR" today={TODAY} initialBalanceMinor={0}
        closings={[]} closeHref="/wallets/1" month="2026-12" walletHref="/wallets/1" />,
    );
    // The starting balance's answer to the same problem (`SignToggle`, DECISIONS: iOS has no numeric pad with a minus).
    expect(html).toMatch(/<button[^>]*aria-label="Minus sign"[^>]*aria-controls="actualBalance"/);
  });
});
