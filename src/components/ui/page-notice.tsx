"use client";

import { useEffect, useSyncExternalStore } from "react";
import { XIcon } from "./picker-icons";

/**
 * A refusal that has lost its place, with a button that takes it away. Announced to screen readers. `byKeyboard`: the button
 * has the focus, which a click with the mouse leaves where it is.
 */
export function Notice({ message, onDismiss }: { message: string; onDismiss: (byKeyboard: boolean) => void }) {
  return (
    <div className="flex items-start gap-1 rounded-xl border border-danger/30 bg-danger-soft py-1 pr-1 pl-3 text-sm text-danger">
      <p role="alert" className="min-w-0 flex-1 py-2 wrap-anywhere">
        {message}
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        // The focus stays where it is, in the field that is being typed in.
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => onDismiss(document.activeElement === e.currentTarget)}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-danger/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:size-11 noscript:hidden!"
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

type Said = { id: number; message: string };
const NONE: readonly Said[] = [];
let said = NONE;
let count = 0;
const listeners = new Set<() => void>();

function show(next: readonly Said[]) {
  said = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Says `message` over the page, until it is dismissed: for a refusal whose form is gone, because it was closed or its page
 * was left while the save ran. The same words twice are two entries that were not saved, and stand there twice.
 */
export function sayOnPage(message: string) {
  // Without the signed-in shell there is nobody to tell (see the cleanup below).
  if (listeners.size > 0) show([...said, { id: ++count, message }]);
}

/**
 * Shows what `sayOnPage` is given, above the Add button, so that it is in view wherever the page is scrolled to. In the
 * `(app)` layout, which stays while its pages change.
 */
export function PageNotices() {
  const shown = useSyncExternalStore(
    subscribe,
    () => said,
    () => NONE,
  );
  // Signing out takes the shell away: whoever signs in next in this tab is not told about somebody else's entries.
  useEffect(() => () => show(NONE), []);
  if (shown.length === 0) return null;
  return (
    <div className="fixed inset-x-4 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+5rem)] z-40 mx-auto max-h-[40dvh] max-w-lg space-y-2 overflow-y-auto">
      {shown.map(({ id, message }) => (
        <Notice key={id} message={message} onDismiss={() => show(said.filter((s) => s.id !== id))} />
      ))}
    </div>
  );
}
