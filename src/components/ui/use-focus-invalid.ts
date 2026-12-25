"use client";

import { useEffect, useRef } from "react";
import { initialFormState, type FormState } from "@/lib/form";

/**
 * A ref for a form: after each refused save the focus goes to the first control marked invalid. The pressed button is
 * disabled while the action runs (and a form keyed on its result is a new form), so the focus has fallen to <body>, and
 * a field's error is read out only with its field.
 *
 * Never out of a field being typed in: a refusal that came with the page (posted before the scripts had loaded) finds
 * the user correcting it, and a late answer can find them in another form of the page.
 */
export function useFocusInvalid(state: FormState) {
  const formRef = useRef<HTMLFormElement>(null);
  const cameWithThePage = useRef(state);
  useEffect(() => {
    if (state === initialFormState || state.ok) return;
    const form = formRef.current;
    const at = document.activeElement;
    // The button may stand outside the form it submits (`form="…"`).
    const inThisForm = form?.contains(at) || (at as Partial<HTMLButtonElement> | null)?.form === form;
    if (at && at !== document.body && (state === cameWithThePage.current || !inThisForm)) return;
    const invalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    // A radio group cannot take the focus; its chosen radio can, or the first.
    const radio = invalid?.querySelector<HTMLElement>("input:checked") ?? invalid?.querySelector<HTMLElement>("input");
    (radio ?? invalid)?.focus();
  }, [state]);
  return formRef;
}
