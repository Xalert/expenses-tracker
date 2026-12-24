"use client";

import { useEffect } from "react";
import { monthStepShortcut } from "@/lib/shortcuts";

/**
 * "[" / "]" on /transactions step to the previous / next month (hrefs null = not a single-month view); "t" goes back
 * to this month (`currentHref` null = already there). Part of the filter row, whose `go` and months it uses: pressed
 * quickly, the keys add up while the list is still on its way. Renders nothing.
 */
export function MonthStepShortcut({
  prevHref,
  nextHref,
  currentHref,
  go,
}: {
  prevHref: string | null;
  nextHref: string | null;
  currentHref: string | null;
  go: (href: string) => void;
}) {
  useEffect(() => {
    if (!prevHref && !nextHref && !currentHref) return;
    function onKeyDown(e: KeyboardEvent) {
      const step = monthStepShortcut(e);
      if (!step) return;
      const href = step === "prev" ? prevHref : step === "next" ? nextHref : currentHref;
      if (!href) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (document.querySelector("[data-expandable-open]")) return;
      e.preventDefault();
      go(href);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [go, prevHref, nextHref, currentHref]);

  return null;
}
