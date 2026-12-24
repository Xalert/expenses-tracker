import { unstable_isUnrecognizedActionError } from "next/navigation";
import { HOST_MISMATCH_MESSAGE } from "./origin-check";

/** The server does not know the action: it was updated after the page was opened, and only a reload helps. */
export const OUTDATED_MESSAGE =
  "The app has been updated since this page was opened, so nothing was saved. Reload the page and try again.";

/** Why the call of a Server Action failed in the browser, where the app can tell; null for any other error. */
export function knownActionFailure(err: unknown): string | null {
  if (unstable_isUnrecognizedActionError(err)) return OUTDATED_MESSAGE;
  if (err instanceof Error && err.message === HOST_MISMATCH_MESSAGE) return HOST_MISMATCH_MESSAGE;
  return null;
}
