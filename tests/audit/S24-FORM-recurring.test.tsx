// Audit proof (sweep of 2026-12-24, area FORM): the repeating entry's edit form, rendered as `useActionState` would after a
// refused save. FORM-3 is the same fault as CALC-13 (S24-CALC.test.tsx).
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { FormState } from "@/lib/form";

const refused = vi.hoisted((): { state?: FormState } => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {} }) }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  // As in the browser once hydrated.
  useSyncExternalStore: <T,>(_subscribe: () => () => void, client: () => T) => client(),
  useActionState: <S,>(_action: unknown, initial: S) => [refused.state ?? initial, () => {}, false],
}));
const { RecurringForm } = await import("@/components/recurring/recurring-form");

it("FORM-2: an “Until” date that was cleared stays cleared after a refused save", () => {
  const form = (
    <RecurringForm
      action={async (s) => s}
      kind="expense"
      today="2026-12-24"
      wallets={[{ id: 1, name: "Bank", currency: "EUR", archived: false }]}
      categories={[{ id: 11, name: "Food", kind: "expense" }]}
      defaults={{ walletId: 1, categoryId: 11, amount: "12.34", note: "", frequency: "monthly", interval: 1, nextDate: "2027-01-24", endDate: "2027-07-12" }}
    />
  );
  expect(renderToStaticMarkup(form)).toContain("12 Jul 2027");
  // An empty date picker posts nothing, so the values that come back have no `endDate`.
  refused.state = {
    message: "Please fix the highlighted fields.",
    fieldErrors: { amount: "Enter a valid amount in EUR (up to 2 decimals)." },
    values: { walletId: "1", categoryId: "11", amount: "12.345", frequency: "monthly", interval: "1", nextDate: "2027-01-24", shownNextDate: "2027-01-24", note: "" },
  };
  const html = renderToStaticMarkup(form);
  expect(html).not.toContain("12 Jul 2027");
  expect(html).not.toContain('name="endDate" value="2027-07-12"');
  expect(html).toContain("No end date");
});
