"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * For a form that can be gone when its answer comes: it was closed, or its page was left, while the action ran. `say` gets
 * each refusal that the form cannot show any more.
 *
 * A navigation waits for a running action, so the form may go in the very commit that brings the answer. A refusal therefore
 * counts as unsaid until the form reports, from an effect, that it shows it (`shown`).
 */
export function useLateAnswer<R>(say: (refusal: R) => void) {
  const open = useRef(false);
  const unsaid = useRef(new Set<R>());
  const latest = useRef(say);
  useEffect(() => {
    latest.current = say;
  });
  useEffect(() => {
    const left = unsaid.current;
    open.current = true;
    return () => {
      open.current = false;
      for (const refusal of left) latest.current(refusal);
      left.clear();
    };
  }, []);
  return {
    /** False once the form is gone. */
    isOpen: useCallback(() => open.current, []),
    /** For the action, with every refusal. */
    refused: useCallback((refusal: R) => {
      if (open.current) unsaid.current.add(refusal);
      else latest.current(refusal);
    }, []),
    shown: useCallback((refusal: R) => {
      unsaid.current.delete(refusal);
    }, []),
  };
}
