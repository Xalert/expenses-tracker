// Sweep of 2026-12-24, area FORM: the entry form's defaults (Duplicate) and the reconcile form. What only a browser
// shows is in e2e/entry-form.spec.ts and e2e/wallets.spec.ts, under the same finding IDs.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import type { FormState } from "@/lib/form";
import { archiveWallet, createWallet } from "@/server/wallets";
import { createTransaction, listTransactions } from "@/server/transactions";
import { createTransfer } from "@/server/transfers";
import { makeUser, useFreshDb } from "../helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }) }));

import { duplicateInitial } from "@/app/(app)/transactions/form-options";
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

const action = () => async (state: FormState) => state;
const selected = (html: string, name: string) => {
  const select = html.match(new RegExp(`<select[^>]*name="${name}"[^>]*>(.*?)</select>`))?.[1] ?? "";
  return [...select.matchAll(/<option [^>]*>/g)]
    .map((m) => m[0])
    .find((tag) => tag.includes(' selected=""'))
    ?.match(/ value="([^"]*)"/)?.[1];
};
type Props = Parameters<typeof EntryForm>[0];
const renderForm = (initial: Props["initial"]) =>
  renderToStaticMarkup(
    <EntryForm wallets={wallets} categories={categories} initial={initial} today={TODAY} transactionAction={action()}
      transferAction={action()} returnTo="/transactions" canTransfer />,
  );

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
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
