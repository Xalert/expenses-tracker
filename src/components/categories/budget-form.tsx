"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { removeBudgetAction, setBudgetAction } from "@/app/(app)/categories/actions";
import { FieldError, FormError, Input, Label, Select, SubmitButton } from "@/components/ui";
import { useActionDone } from "@/components/ui/use-action-done";
import { useFocusInvalid } from "@/components/ui/use-focus-invalid";
import type { FormState } from "@/lib/form";
import { formatMoney, minorToInputValue } from "@/lib/money";
import type { BudgetView } from "@/server/budgets";

/**
 * Set, change or remove a monthly budget, inside a /categories row's editor (`target`: the category id, or null for
 * the overall budget). One amount for every month, in one currency of the user's wallets (`currencies`, archived
 * wallets included; a select when there are several). What is typed stays when React resets the form after an answer
 * (`onReset`). The currency stays the one the form was opened with: the
 * page's follows the wallet group, which another tab may change while an amount is typed here. A budget that is changed
 * meanwhile (a save of this row was still on its way when the row was opened again) is shown, unless something has been
 * typed: the next save would put the old amount back. Without wallets it only says why there is no form.
 */
export function BudgetForm({
  target,
  subject,
  budget,
  currencies,
  defaultCurrency,
  onDone,
}: {
  target: number | null;
  /** "Food" / "all spending": used in the label and the remove button. */
  subject: string;
  budget: BudgetView | undefined;
  currencies: readonly string[];
  /** The currency offered for a new budget (the page's, when it is one of `currencies`). */
  defaultCurrency: string | null;
  /** `open` is false when the row has been closed since. */
  onDone: (result: FormState, open: boolean) => void;
}) {
  const [state, formAction] = useActionDone(setBudgetAction.bind(null, target), [budgetOf(target, subject), "changed"], onDone);
  const formRef = useFocusInvalid(state);
  const [offered, setOffered] = useState(
    () => budget?.currency ?? (defaultCurrency && currencies.includes(defaultCurrency) ? defaultCurrency : currencies[0]),
  );
  const storedAmount = budget ? minorToInputValue(budget.amountMinor, budget.currency) : "";
  const before = useRef({ amount: storedAmount, currency: offered });
  useLayoutEffect(() => {
    const input = formRef.current?.elements.namedItem("amount");
    if (!(input instanceof HTMLInputElement)) return;
    const now = { amount: storedAmount, currency: budget?.currency ?? before.current.currency };
    // Both or neither: an amount is one in its currency.
    const untouched =
      input.value === before.current.amount && new FormData(input.form!).get("currency") === before.current.currency;
    if (untouched) {
      input.value = now.amount;
      setOffered(now.currency);
    }
    before.current = now;
  }, [formRef, storedAmount, budget?.currency]);
  const key = target === null ? "overall" : String(target);
  const amountId = `budget-${key}-amount`;
  const currencyId = `budget-${key}-currency`;
  const noteId = `budget-${key}-note`;

  if (currencies.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Add a wallet to set a budget: a budget is in the currency of one of your wallets.
      </p>
    );
  }

  const v = state.values;
  const currency = v?.currency ?? offered ?? currencies[0];
  // A budget whose currency is no longer held (its last wallet was deleted) still shows it; saving it is refused.
  const options = currencies.includes(currency) ? currencies : [...currencies, currency].sort();
  const amount = v?.amount ?? storedAmount;
  const amountError = state.fieldErrors?.amount;
  const currencyError = state.fieldErrors?.currency;

  return (
    <div className="space-y-2">
      <form ref={formRef} action={formAction} onReset={(e) => e.preventDefault()} noValidate className="space-y-1.5">
        <Label htmlFor={amountId}>{target === null ? "Monthly budget for all spending" : `Monthly budget for “${subject}”`}</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id={amountId}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder={budget ? undefined : "No budget"}
            defaultValue={amount}
            error={amountError}
            aria-describedby={noteId}
            className="min-w-0 flex-1 basis-28 tabular-nums"
          />
          {options.length > 1 ? (
            <>
              <label htmlFor={currencyId} className="sr-only">
                Budget currency
              </label>
              <Select
                key={currency}
                id={currencyId}
                name="currency"
                defaultValue={currency}
                error={currencyError}
                className="w-24!"
              >
                {options.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </>
          ) : (
            <>
              <input type="hidden" name="currency" value={currency} />
              <span className="flex h-11 items-center text-sm font-semibold text-muted-foreground">{currency}</span>
            </>
          )}
          <SubmitButton variant="secondary" pendingLabel="Saving…" className="shrink-0">
            {budget ? "Save budget" : "Set budget"}
          </SubmitButton>
        </div>
        <FieldError id={amountId}>{amountError}</FieldError>
        {options.length > 1 ? (
          <FieldError id={currencyId}>{currencyError}</FieldError>
        ) : (
          currencyError && (
            <p role="alert" className="text-sm text-danger">
              {currencyError}
            </p>
          )
        )}
        <p id={noteId} className="text-xs text-muted-foreground">
          {budget ? `Now ${formatMoney(budget.amountMinor, budget.currency)} a month. ` : ""}
          The same amount every month, over all your wallets and groups; spending in other currencies is converted at
          each day&apos;s rate.
        </p>
        <FormError message={state.message ?? state.fieldErrors?.categoryId} />
      </form>
      {budget && <RemoveBudgetButton target={target} subject={subject} onDone={onDone} />}
    </div>
  );
}

/** What a refusal is about when it has to be said outside the form. */
const budgetOf = (target: number | null, subject: string) =>
  target === null ? "The overall budget" : `The budget for “${subject}”`;

function RemoveBudgetButton({
  target,
  subject,
  onDone,
}: {
  target: number | null;
  subject: string;
  onDone: (result: FormState, open: boolean) => void;
}) {
  const [state, formAction] = useActionDone(removeBudgetAction.bind(null, target), [budgetOf(target, subject), "removed"], onDone);
  return (
    <form action={formAction}>
      <SubmitButton variant="ghost" pendingLabel="Removing…" className="-ml-3 text-danger! hover:bg-danger-soft!">
        Remove the budget{target === null ? "" : ` for ${subject}`}
      </SubmitButton>
      {!state.ok && state.message && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
    </form>
  );
}
