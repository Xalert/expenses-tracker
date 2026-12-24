// Sweep of 2026-12-24, area FORM: the reconcile form. What only a browser shows is in e2e/wallets.spec.ts, under the same
// finding ID.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FormState } from "@/lib/form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }) }));

import { ReconcileForm } from "@/components/wallets/reconcile-form";

const TODAY = "2026-12-24";
const action = () => async (state: FormState) => state;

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
