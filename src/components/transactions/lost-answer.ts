import { unstable_rethrow } from "next/navigation";
import { knownActionFailure } from "@/lib/action-failure";
import type { FormState } from "@/lib/form";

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
      const message =
        knownActionFailure(err) ??
        "No confirmation from the server: this may or may not have been saved. Check before you try again.";
      return { message } as S;
    }
  };
}
