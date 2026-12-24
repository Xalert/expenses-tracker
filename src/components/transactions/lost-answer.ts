import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import type { FormState } from "@/lib/form";
import { HOST_MISMATCH_MESSAGE } from "@/lib/origin-check";

/** The server does not know the action: it was updated after the page was opened, and only a reload helps. */
export const OUTDATED_MESSAGE =
  "The app has been updated since this page was opened, so nothing was saved. Reload the page and try again.";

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
      const message = unstable_isUnrecognizedActionError(err)
        ? OUTDATED_MESSAGE
        : err instanceof Error && err.message === HOST_MISMATCH_MESSAGE
          ? HOST_MISMATCH_MESSAGE
          : "No confirmation from the server: this may or may not have been saved. Check before you try again.";
      return { message } as S;
    }
  };
}
