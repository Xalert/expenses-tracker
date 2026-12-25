import { EntryForm, type EntryKind } from "@/components/transactions/entry-form";
import { Card, EmptyState, LinkButton } from "@/components/ui";
import type { CurrentUser } from "@/lib/auth";
import { todayInZone } from "@/lib/dates";
import { getGroupScope } from "@/lib/group-scope";
import { isFrequency } from "@/lib/recurrence";
import { listWallets } from "@/server/wallets";
import { createTransactionAction, createTransferAction } from "../actions";
import { categoryOptions, duplicateInitial, kindSwitchHrefs, param, parseId, tagOptions, walletOptions } from "../form-options";

const KINDS: EntryKind[] = ["expense", "income", "transfer"];

export type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The body of "Add transaction": the entry form, or "create a wallet first". Shared by the full page
 * (`transactions/new/page.tsx`) and the dialog (`@modal/(.)transactions/new/page.tsx`); the caller checks the session
 * and supplies the heading.
 */
export async function NewEntry({
  user,
  searchParams,
  returnTo,
  variant = "page",
}: {
  user: Pick<CurrentUser, "id" | "timeZone">;
  searchParams: SearchParams;
  returnTo: string;
  /** "dialog" from the intercepted route: no card, and a save closes the dialog instead of redirecting. */
  variant?: "page" | "dialog";
}) {
  const userId = user.id;
  const wallets = await walletOptions(userId);

  if (wallets.length === 0) {
    const empty = (
      <EmptyState
        // Under the dialog's own h2 title; on the full page it follows the page's h1.
        headingLevel={variant === "dialog" ? 3 : 2}
        title="Create a wallet first"
        description="Transactions belong to a wallet — cash, a bank account, a card. Add one to start tracking."
        // From the dialog, in its place in the history, like every link that leaves it (see `EntryForm`).
        action={<LinkButton href="/wallets/new" replace={variant === "dialog"}>Create a wallet</LinkButton>}
      />
    );
    return variant === "dialog" ? empty : <Card>{empty}</Card>;
  }

  const kindParam = param(searchParams.kind);
  const askedKind = KINDS.find((k) => k === kindParam);
  const walletParam = parseId(searchParams.wallet);
  // A `wallet` param wins; else the first active wallet of the selected group, if it has one.
  const { selected } = await getGroupScope();
  const groupFirst = selected ? (await listWallets(userId, { groupId: selected.id }))[0]?.id : undefined;
  const walletId = wallets.some((w) => w.id === walletParam) ? walletParam! : groupFirst;

  const today = todayInZone(user.timeZone);
  const repeatParam = param(searchParams.repeat);
  const categories = await categoryOptions(userId);
  // "Duplicate": `?from=<id>` wins over `kind` / `wallet`.
  const from = parseId(searchParams.from);
  const copied = await duplicateInitial(userId, from, today, { wallets, categories });
  return (
    <EntryForm
      // A different source (or none) is a different form: its defaults apply on mount only. By the link, not by the entry:
      // that may be deleted while the next one is being typed ("Keep open for another").
      key={from ? `from-${from}` : "new"}
      variant={variant}
      wallets={wallets}
      categories={categories}
      tags={await tagOptions(userId)}
      initial={copied ?? { kind: askedKind ?? "expense", walletId, fromWalletId: walletId, date: today }}
      today={today}
      timeZone={user.timeZone}
      transactionAction={createTransactionAction}
      transferAction={createTransferAction}
      returnTo={returnTo}
      canTransfer={wallets.length >= 2}
      // Dialog and full page share the draft "Manage categories" keeps. A copy has none: it would show the values of
      // whatever was typed before instead of the entry's.
      draftKey={copied ? undefined : `${userId}:new`}
      // "Income" on a wallet's page is an income of that wallet, whatever was left behind for another.
      asked={askedKind && `${askedKind}:${walletParam ?? ""}`}
      // `?repeat=monthly` (the "New" button of /recurring) preselects Repeat.
      repeat={{ frequency: isFrequency(repeatParam) ? repeatParam : "never" }}
      // Without JavaScript the kind switch is links to this page (the dialog never shows without scripts).
      kindHrefs={variant === "page" ? kindSwitchHrefs("/transactions/new", searchParams) : undefined}
    />
  );
}
