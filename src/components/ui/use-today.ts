"use client";

import { useEffect, useRef, useState } from "react";
import { todayInZone } from "@/lib/dates";

const LOOK_EVERY_MS = 60_000;

/**
 * The user's today for a form that may stay open past midnight (a phone brings an app back as it was left the day
 * before): `today`, the page's, until the day changes in the account's zone, then the new one. `onNewDay` is called
 * with both. The clock is read every minute and when the page is taken up again, never during a render.
 *
 * A device that is on another day than the server to begin with (a wrong clock) is not followed, and an account without
 * a zone has the server's today.
 */
export function useToday(
  today: string,
  timeZone: string | null | undefined,
  onNewDay?: (before: string, now: string) => void,
): string {
  const [latest, setLatest] = useState(today);
  const onNewDayRef = useRef(onNewDay);
  useEffect(() => {
    onNewDayRef.current = onNewDay;
  });

  useEffect(() => {
    if (!timeZone || todayInZone(timeZone) !== today) return;
    let day = today;
    function look() {
      const now = todayInZone(timeZone);
      if (now <= day) return;
      onNewDayRef.current?.(day, now);
      day = now;
      setLatest(now);
    }
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
    // Not on `today`: a refresh can bring the new day before the clock is read, and `onNewDay` must still be called.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeZone]);

  return latest > today ? latest : today;
}
