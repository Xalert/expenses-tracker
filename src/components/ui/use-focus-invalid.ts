"use client";

import { useEffect, useRef } from "react";
import { initialFormState, type FormState } from "@/lib/form";

/**
 * A ref for a form: after each refused save the focus goes to the first control marked invalid. The pressed button is
 * disabled while the action runs (and a form keyed on its result is a new form), so the focus has fallen to <body>, and
 * a field's error is read out only with its field.
 */
export function useFocusInvalid(state: FormState) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state === initialFormState || state.ok) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);
  return formRef;
}
