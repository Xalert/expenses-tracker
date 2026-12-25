"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** False in the server's HTML and while it hydrates, true afterwards (at once in what mounts later, e.g. a dialog). */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
