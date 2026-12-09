import type { Metadata } from "next";
import { Card, CardBody, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { NEW_WALLET_DESCRIPTION, NewWallet } from "./new-wallet";

export const metadata: Metadata = { title: "New wallet" };

/**
 * A page, not a dialog: these URLs were intercepted into the `@modal` slot until the Add dialog (N) opened over a
 * reloaded one turned into the full `/transactions/new` on its next refresh and lost what was typed (LIVE2-1 in
 * `docs/audits/2026-12-09-project-sweep.md`; DECISIONS "Audit sweep").
 */
export default async function NewWalletPage() {
  await requireUser();
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="New wallet" description={NEW_WALLET_DESCRIPTION} />
      <Card>
        <CardBody>
          <NewWallet />
        </CardBody>
      </Card>
    </div>
  );
}
