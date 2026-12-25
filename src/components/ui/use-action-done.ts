"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { initialFormState, refusalText, type FormState } from "@/lib/form";
import { LOST_MESSAGE, refreshWhenAnswered, refusalOf, withLostAnswer, type About } from "@/lib/lost-answer";
import { useSayRefused } from "./expandable-row";
import { useHydrated } from "./use-hydrated";
import { useLateAnswer } from "./use-late-answer";

/**
 * `useActionState` for the forms of the signed-in app (the entry form, which takes the next entry meanwhile, has its own way):
 * no answer is lost.
 *
 * - `onDone` is called once with each `ok` result; `open` is false when the form has been closed since, so whatever is open
 *   now is not its own. It is called from the action and not from an effect on the state: an action that revalidates brings
 *   the refreshed page along with its result, and a form that is gone from that page (an archived group's row, a removed
 *   rate's) never runs the effect.
 * - An answer that never comes is a message on the form (`withLostAnswer`), and the page is refreshed once the server
 *   answers again: it may have been saved.
 * - A refusal that finds the form gone is said under its row or over the page, after `about`.
 *
 * Until the page is hydrated, and without JavaScript, the form posts the Server Action as it is.
 */
export function useActionDone<S extends FormState>(
  action: (prev: S, formData: FormData) => Promise<S>,
  about: About,
  onDone?: (result: S, open: boolean) => void,
  initialState: S = initialFormState as S,
): [state: S, formAction: (formData: FormData) => void, pending: boolean] {
  const router = useRouter();
  const hydrated = useHydrated();
  const say = useSayRefused();
  const { isOpen, refused, shown } = useLateAnswer<S>((refusal) => {
    // Without a reason it is a question (the bulk bar's "Delete 12 entries?"), which went with the form.
    if (refusalText(refusal)) say(refusalOf(about, refusal));
  });
  async function actionThenDone(prev: S, formData: FormData): Promise<S> {
    const next = await withLostAnswer(action)(prev, formData);
    if (next.ok) onDone?.(next, isOpen());
    else refused(next);
    if (next.message === LOST_MESSAGE) void refreshWhenAnswered(router.refresh);
    return next;
  }
  const [state, formAction, pending] = useActionState<S, FormData>(
    (hydrated ? actionThenDone : action) as (prev: Awaited<S>, formData: FormData) => Promise<S>,
    initialState as Awaited<S>,
  );
  useEffect(() => shown(state), [state, shown]);
  return [state, formAction, pending];
}
