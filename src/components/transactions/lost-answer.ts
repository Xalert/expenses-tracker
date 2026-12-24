import { unstable_rethrow } from "next/navigation";
import { knownActionFailure } from "@/lib/action-failure";
import { formValues, type FormState } from "@/lib/form";

/** The answer never came: the entry may be stored all the same. */
export const LOST_MESSAGE =
  "No confirmation from the server: this may or may not have been saved. Check before you try again.";

/**
 * `action`, with an answer that never came (no connection, a proxy's error page, a server error) turned into a message
 * on the form. Uncaught, the error page replaces the whole app and everything typed with it. The connection can also
 * break after the server has saved, so the message does not claim that nothing was. Next.js's own errors
 * (`redirect()`, `notFound()`) are passed on.
 */
export function withLostAnswer<S extends FormState>(
  action: (prev: S, formData: FormData) => Promise<S>,
): (prev: S, formData: FormData) => Promise<S> {
  return async (prev, formData) => {
    try {
      return await action(prev, formData);
    } catch (err) {
      unstable_rethrow(err);
      return { message: knownActionFailure(err) ?? LOST_MESSAGE, values: formValues(formData) } as S;
    }
  };
}

/**
 * What is said of a refused save when the form has gone on to another entry, or is closed: it names the one it is
 * about, as it was sent. `state` is the answer, with the values that were sent.
 */
export function refusalOf({ message, fieldErrors, values = {} }: FormState): string {
  // Only the form that edits a transfer posts no kind.
  const entry = `The ${values.kind ?? "transfer"}${values.amount ? ` of ${values.amount}` : ""}`;
  if (message === LOST_MESSAGE) {
    return `${entry} may or may not have been saved: there was no confirmation from the server. Check before you try again.`;
  }
  return `${entry} was not saved. ${Object.values(fieldErrors ?? {}).join(" ") || message}`;
}

const ASK_AGAIN_MS = 5_000;
const ASK_TIMES = 60;

/**
 * Refreshes the page once the server answers again, so that whoever checks after a missing answer sees what was saved.
 * Not before: without a connection a refresh ends as the browser's own error page.
 */
export async function refreshWhenAnswered(refresh: () => void): Promise<void> {
  for (let i = 0; i < ASK_TIMES; i++) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    const answers = await fetch("/api/health", { cache: "no-store" }).then(
      (response) => response.ok,
      () => false,
    );
    if (answers) return refresh();
  }
}
