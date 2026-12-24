"use client";

import { useEffect, useRef } from "react";
import { initialFormState, type FormState } from "@/lib/form";
import { focusIsFree } from "./focus";

/**
 * The ref for the name field of a rename form in an opened row. It is focused and selected when the row opens, and focused
 * again after a refusal, unless the user has gone on to something else meanwhile. The form keeps what is in it when React
 * resets it after an answer (`onReset`): it may have been typed since the save was sent.
 *
 * `stored` is the name as the page has it. It can change under the open form: a save of this row that was still on its way
 * when the row was opened again, or another tab's. A field nobody has changed follows it, or the next save, of the colour
 * say, would put the old name back.
 */
export function useNameField(state: FormState, stored: string) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    if (!input || state.ok) return;
    if (state === initialFormState) {
      input.focus();
      input.select();
    } else if (focusIsFree(input.form)) {
      input.focus();
    }
  }, [state]);

  const before = useRef(stored);
  useEffect(() => {
    const input = ref.current;
    if (input && before.current !== stored && input.value === before.current) {
      input.value = stored;
      if (document.activeElement === input) input.select();
    }
    before.current = stored;
  }, [stored]);
  return ref;
}
