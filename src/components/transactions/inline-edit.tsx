"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  deleteTransactionAction,
  deleteTransferAction,
  updateTransactionInlineAction,
  updateTransferInlineAction,
} from "@/app/(app)/transactions/actions";
import { RepeatIcon } from "@/components/shell/icons";
import { useExpandableRow } from "@/components/ui/expandable-row";
import { useToday } from "@/components/ui/use-today";
import { withReturnTo } from "@/lib/return-to";
import { ConfirmDeleteForm } from "./confirm-delete-form";
import { EntryForm, type CategoryOption, type WalletOption } from "./entry-form";
import type { TagOption } from "./tags-field";

/** What a row's editor starts from; built on the server from the row's `TransactionView` (`inlineEntryOf`). */
export type InlineEntry =
  | {
      type: "transaction";
      id: number;
      kind: "expense" | "income";
      walletId: number;
      categoryId?: number;
      amount: string;
      date: string;
      note: string;
      /** Its tags as the field shows them ("holiday 2026, reimbursable"). */
      tags?: string;
      /** The repeating rule that made the entry: the footer links to it on /recurring. */
      recurringId?: number | null;
    }
  | {
      type: "transfer";
      transferId: number;
      /** The row's own leg (what "Duplicate" passes as `?from=`). */
      entryId: number;
      fromWalletId: number;
      toWalletId: number;
      amount: string;
      receivedAmount?: string;
      date: string;
      note: string;
    };

type InlineEditContext = {
  /** Whose entries these are: part of the editors' draft keys (`EntryForm` `draftKey`). */
  userId: number;
  /** Every wallet of the user, archived ones flagged (each editor keeps the active ones plus those it uses). */
  wallets: WalletOption[];
  categories: CategoryOption[];
  /** The user's today when the page was made, and their zone: a list left open over midnight goes on to the next day. */
  today: string;
  timeZone: string | null;
  /** The list URL: where Delete returns to and the "Open as page" link's `returnTo`. */
  returnTo: string;
  /** The user's tags, offered by the editors' Tags field (none given: the field still takes typed names). */
  tags?: readonly TagOption[];
};

const Context = createContext<InlineEditContext | null>(null);

/** Hands the wallets, categories, tags and today to every row editor once, instead of once per row. */
export function InlineEditProvider({ children, ...value }: InlineEditContext & { children: ReactNode }) {
  const today = useToday(value.today, value.timeZone);
  const memo = useMemo(
    () => ({
      userId: value.userId,
      wallets: value.wallets,
      categories: value.categories,
      today,
      timeZone: value.timeZone,
      returnTo: value.returnTo,
      tags: value.tags,
    }),
    [value.userId, value.wallets, value.categories, today, value.timeZone, value.returnTo, value.tags],
  );
  return <Context.Provider value={memo}>{children}</Context.Provider>;
}

/**
 * The open row's editor: `EntryForm variant="inline"` bound to the inline update action, with Delete (confirms; the
 * delete action redirects back to the list) and a plain "Open as page" link to the edit page in its footer.
 */
export function InlineEditPanel({ entry, rowKey }: { entry: InlineEntry; rowKey: string }) {
  const ctx = useContext(Context);
  if (!ctx) throw new Error("InlineEditPanel must be inside an InlineEditProvider.");
  const row = useExpandableRow();
  const router = useRouter();
  const isTransfer = entry.type === "transfer";
  const boundId = isTransfer ? entry.transferId : entry.id;

  const action = useMemo(
    () =>
      isTransfer
        ? updateTransferInlineAction.bind(null, boundId)
        : updateTransactionInlineAction.bind(null, boundId),
    [isTransfer, boundId],
  );

  const used = isTransfer ? [entry.fromWalletId, entry.toWalletId] : [entry.walletId];
  const wallets = ctx.wallets.filter((w) => !w.archived || used.includes(w.id));
  const categories = ctx.categories.filter((c) => !c.archived || (!isTransfer && c.id === entry.categoryId));
  const editHref = isTransfer ? `/transactions/transfers/${boundId}/edit` : `/transactions/${boundId}/edit`;
  const noun = isTransfer ? "transfer" : entry.kind;

  return (
    <div className="px-4 pt-1 pb-4 sm:px-[18px]">
      <EntryForm
        variant="inline"
        idPrefix={`edit-${rowKey}-`}
        draftKey={`${ctx.userId}:edit-${rowKey}-`}
        wallets={wallets}
        categories={categories}
        initial={
          isTransfer
            ? {
                kind: "transfer",
                fromWalletId: entry.fromWalletId,
                toWalletId: entry.toWalletId,
                amount: entry.amount,
                receivedAmount: entry.receivedAmount,
                date: entry.date,
                note: entry.note,
              }
            : {
                kind: entry.kind,
                walletId: entry.walletId,
                categoryId: entry.categoryId,
                amount: entry.amount,
                date: entry.date,
                note: entry.note,
                tags: entry.tags,
              }
        }
        tags={ctx.tags}
        today={ctx.today}
        timeZone={ctx.timeZone}
        transactionAction={isTransfer ? undefined : action}
        transferAction={isTransfer ? action : undefined}
        returnTo={ctx.returnTo}
        submitLabel="Save"
        canTransfer
        onCancel={() => row.close()}
        onSaved={(message, open) => {
          row.saved(message, open);
          router.refresh();
        }}
        onRefused={row.refused}
        footerStart={
          <>
            <ConfirmDeleteForm
              action={isTransfer ? deleteTransferAction : deleteTransactionAction}
              id={boundId}
              returnTo={ctx.returnTo}
              confirmMessage={
                isTransfer
                  ? "Delete this transfer? Both sides of it will be removed. This cannot be undone."
                  : `Delete this ${noun}? This cannot be undone.`
              }
              variant="ghost"
              className="-ml-3 text-danger! hover:bg-danger-soft!"
              pendingLabel="Deleting…"
              onConfirmed={() => row.removing(isTransfer ? "Transfer deleted." : `${noun === "income" ? "Income" : "Expense"} deleted.`)}
            >
              Delete
            </ConfirmDeleteForm>
            <Link
              href={withReturnTo(editHref, ctx.returnTo)}
              className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Open as page
            </Link>
            {/* The Add form prefilled from this entry, dated today (opens as the dialog from inside the app). */}
            <Link
              href={withReturnTo(`/transactions/new?from=${isTransfer ? entry.entryId : entry.id}`, ctx.returnTo)}
              className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline"
            >
              Duplicate
            </Link>
            {!isTransfer && entry.recurringId != null && (
              <Link
                href={`/recurring#rule-${entry.recurringId}`}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline"
              >
                <RepeatIcon className="size-4" />
                Repeating entry
              </Link>
            )}
          </>
        }
      />
    </div>
  );
}
