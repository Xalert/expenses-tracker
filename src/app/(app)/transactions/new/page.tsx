import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { safeReturnTo } from "@/lib/return-to";
import { NewEntry, type SearchParams } from "./new-entry";

export const metadata: Metadata = { title: "Add transaction" };

/** The full page (direct visit, reload, no JS). A link from inside the app opens `@modal/(.)transactions/new`. */
export default async function NewTransactionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const sp = await searchParams;

  return (
    // `data-add-page`: no Add button (globals.css) and no N here, which would open an empty form over this one.
    <div className="mx-auto max-w-2xl" data-add-page="">
      <PageHeader title="Add transaction" />
      <NewEntry user={user} searchParams={sp} returnTo={safeReturnTo(sp.returnTo)} />
    </div>
  );
}
