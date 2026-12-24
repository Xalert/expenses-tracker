"use client";

import { useActionState, useSyncExternalStore } from "react";
import { initialFormState, type FormState } from "@/lib/form";

const noop = () => () => {};

/**
 * `useActionState` for a one-click form, plus `onDone`, called once with each `ok` result. It is called from the action
 * and not from an effect on the state: an action that revalidates brings the refreshed page along with its result, and
 * a form that is gone from that page (an archived group's row, a removed rate's) never runs the effect. Until the page
 * is hydrated, and without JavaScript, the form posts the Server Action as it is.
 */
export function useActionDone(
  action: (prev: FormState, formData: FormData) => Promise<FormState>,
  onDone?: (result: FormState) => void,
) {
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  async function actionThenDone(prev: FormState, formData: FormData): Promise<FormState> {
    const next = await action(prev, formData);
    if (next.ok) onDone?.(next);
    return next;
  }
  return useActionState(hydrated && onDone ? actionThenDone : action, initialFormState);
}
