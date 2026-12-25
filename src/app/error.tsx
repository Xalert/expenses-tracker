"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui";
import { knownActionFailure, OUTDATED_MESSAGE } from "@/lib/action-failure";

/**
 * The app's error boundary (below the root layout). It names the two failures with a known cause — a form refused
 * because a reverse proxy does not pass the Host header (src/proxy.ts answers those with HOST_MISMATCH_MESSAGE), and a
 * form sent from a page of an older version of the app — and otherwise says something went wrong; server errors arrive
 * with a generic message and a digest anyway.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const known = knownActionFailure(error);
  const outdated = known === OUTDATED_MESSAGE;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-2xl font-semibold text-foreground">
        {outdated ? "This page is out of date" : known ? "Request refused" : "Something went wrong"}
      </h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {known ?? "The page could not be shown or the change could not be saved. Try again."}
      </p>
      <Button variant="secondary" onClick={() => (outdated ? window.location.reload() : retry())}>
        {outdated ? "Reload" : "Try again"}
      </Button>
    </main>
  );
}
