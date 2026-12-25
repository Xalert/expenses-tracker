"use client";

import { useEffect, useState } from "react";
import { DatePicker, Field, Input, Select, SubmitButton } from "@/components/ui";
import { useActionDone } from "@/components/ui/use-action-done";
import { useFocusInvalid } from "@/components/ui/use-focus-invalid";
import type { FormState } from "@/lib/form";
import { FormStatus, resultKey } from "../account/form-status";
import { deleteManualRateAction, setManualRateAction } from "./actions";

/**
 * A removed rate's row is gone with the refreshed list, so its Remove button tells the form of the same currency
 * (`values.currency` of the action's result) through this window event, and the form says it.
 */
const RATE_REMOVED_EVENT = "rates:removed";

/**
 * "1 KWD = [rate] [EUR ▾] from [date]" for one currency. Keyed on the action result, so a failed save refills the
 * fields and a successful one clears the rate. Its status line has the last thing done in the card: a save, or a rate
 * removed from the list above it.
 */
export function RateForm({ currency, bases, today }: { currency: string; bases: string[]; today: string }) {
  const [state, formAction] = useActionDone(setManualRateAction, [`The rate for ${currency}`, "saved"]);
  const formRef = useFocusInvalid(state);
  const [removal, setRemoval] = useState<{ result: FormState; after: FormState } | null>(null);
  useEffect(() => {
    function onRemoved(e: Event) {
      const result = (e as CustomEvent<FormState>).detail;
      if (result.values?.currency === currency) setRemoval({ result, after: state });
    }
    window.addEventListener(RATE_REMOVED_EVENT, onRemoved);
    return () => window.removeEventListener(RATE_REMOVED_EVENT, onRemoved);
  }, [currency, state]);
  const v = state.ok ? {} : (state.values ?? {});
  const err = state.fieldErrors ?? {};
  const id = (name: string) => `${name}-${currency}`;
  return (
    <form key={resultKey(state)} ref={formRef} action={formAction} className="space-y-3" aria-label={`New rate for ${currency}`}>
      <FormStatus state={removal?.after === state ? removal.result : state} />
      <input type="hidden" name="currency" value={currency} />
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]">
        <Field id={id("rate")} label={`1 ${currency} =`} error={err.rate ?? err.currency}>
          <Input
            id={id("rate")}
            name="rate"
            inputMode="decimal"
            autoComplete="off"
            placeholder="3.25"
            defaultValue={v.rate ?? ""}
            error={err.rate ?? err.currency}
            required
          />
        </Field>
        <Field id={id("base")} label="Currency" error={err.base}>
          <Select id={id("base")} name="base" defaultValue={v.base ?? bases[0]} error={err.base}>
            {bases.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={id("effectiveDate")} label="From" error={err.effectiveDate}>
          <DatePicker
            id={id("effectiveDate")}
            name="effectiveDate"
            today={today}
            defaultValue={v.effectiveDate ?? today}
            error={err.effectiveDate}
            required
          />
        </Field>
      </div>
      <SubmitButton size="sm" pendingLabel="Saving…">
        Save rate
      </SubmitButton>
    </form>
  );
}

/** Removes one rate (a small form, so it works without JavaScript too). */
export function DeleteRateButton({ id, label }: { id: number; label: string }) {
  const [state, formAction] = useActionDone(deleteManualRateAction, [`The rate ${label}`, "removed"], (detail) =>
    window.dispatchEvent(new CustomEvent<FormState>(RATE_REMOVED_EVENT, { detail })),
  );
  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      {!state.ok && state.message && (
        <span role="alert" className="text-xs text-danger">
          {state.message}
        </span>
      )}
      <SubmitButton size="sm" variant="secondary" pendingLabel="Removing…" aria-label={`Remove ${label}`}>
        Remove
      </SubmitButton>
    </form>
  );
}
