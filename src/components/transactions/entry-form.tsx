"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createCategoryFromEntryAction, type NewCategoryState } from "@/app/(app)/transactions/actions";
import {
  Button,
  Card,
  CardBody,
  DatePicker,
  FieldError,
  FormError,
  Input,
  PillPicker,
  Segmented,
  Select,
  SubmitButton,
  buttonClasses,
  pillClasses,
  useCloseDialog,
} from "@/components/ui";
import { BigAmount } from "@/components/ui/big-amount";
import { CalendarIcon } from "@/components/ui/picker-icons";
import { useActionDone } from "@/components/ui/use-action-done";
import { GroupDot } from "@/components/wallets/group-dot";
import { cn } from "@/lib/cn";
import { addDays, formatDate } from "@/lib/dates";
import { initialFormState, type FormState } from "@/lib/form";
import { countOccurrencesAfter, isFrequency, unitLabel, type Frequency } from "@/lib/recurrence";
import { sanitizeDraft, saveEntryDraft, takeEntryDraft, type DraftField } from "./entry-draft";
import { NewCategoryInline } from "./new-category-inline";
import { TagsField, type TagOption } from "./tags-field";

export type EntryKind = "expense" | "income" | "transfer";

export type WalletOption = {
  id: number;
  name: string;
  currency: string;
  archived: boolean;
  /** The wallet's group name; set only when the user has two or more groups (the pickers then group by it). */
  groupName?: string;
};
/** `archived`: only offered where an entry already uses it (the name then carries "(archived)"). */
/** `color`: the category's colour (a `GROUP_COLORS` key), shown as a dot in its pill. */
export type CategoryOption = { id: number; name: string; kind: "expense" | "income"; archived?: boolean; color?: string | null };

export type EntryInitialValues = {
  kind: EntryKind;
  walletId?: number;
  categoryId?: number;
  amount?: string;
  date: string;
  note?: string;
  fromWalletId?: number;
  toWalletId?: number;
  receivedAmount?: string;
  /** Expense / income: the entry's tags as the field shows them ("holiday 2026, reimbursable"). */
  tags?: string;
};

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;
type CategoryAction = (prev: NewCategoryState, formData: FormData) => Promise<NewCategoryState>;

/** The dashed pill after the category pills ("+ New category", "Manage categories"). */
const dashedPill =
  "inline-flex min-h-11 items-center rounded-full border border-dashed border-border-strong px-4 text-sm font-semibold " +
  "text-muted-foreground transition-colors hover:text-foreground sm:min-h-10";

const KIND_LABEL: Record<EntryKind, string> = { expense: "Expense", income: "Income", transfer: "Transfer" };

/** Small muted heading over a group of pills (and the visible label of the big amount inputs). */
const sectionLabel = "text-[13px] font-semibold text-muted-foreground";
const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

// Stable small ids for action-state objects. The form is keyed by them so it remounts after every action
// result: React resets a form after its action runs, which would otherwise snap the controlled <select>s
// back to their initial options while their React state still holds the user's choice. The remount is also what
// clears the amount and note after a "Keep open for another" save (a success state carries no `values`).
const stateIds = new WeakMap<object, number>();
let nextStateId = 0;
function stateId(state: object): number {
  let id = stateIds.get(state);
  if (id === undefined) {
    id = nextStateId++;
    stateIds.set(state, id);
  }
  return id;
}

function walletLabel(w: WalletOption) {
  return `${w.name} (${w.currency})${w.archived ? " — archived" : ""}`;
}

/**
 * The <option>s of a wallet <select>: one <optgroup> per group (in the order the wallets come) when the wallets carry
 * a group name, else a flat list. `disabledId` greys one wallet out (a transfer's other side).
 */
function WalletSelectOptions({ wallets, disabledId }: { wallets: WalletOption[]; disabledId?: string }) {
  const option = (w: WalletOption) => (
    <option key={w.id} value={w.id} disabled={disabledId !== undefined && String(w.id) === disabledId}>
      {walletLabel(w)}
    </option>
  );
  if (!wallets.some((w) => w.groupName)) return <>{wallets.map(option)}</>;
  const groups = new Map<string, WalletOption[]>();
  for (const w of wallets) groups.set(w.groupName ?? "", [...(groups.get(w.groupName ?? "") ?? []), w]);
  return (
    <>
      {[...groups].map(([name, list]) => (
        <optgroup key={name} label={name}>
          {list.map(option)}
        </optgroup>
      ))}
    </>
  );
}

/**
 * The shared add / edit form with an Expense / Income / Transfer switch. Pass `transactionAction` to allow
 * expense/income and `transferAction` to allow transfers (the Add form passes both; each edit page passes one).
 *
 * `variant="page"` (default) is the full-page form: a card, Cancel links to `returnTo`, and the action redirects.
 * `variant="dialog"` is the Add dialog: no card, it posts `mode=dialog` so the create actions return
 * `{ ok: true, message }`, and on success it either closes the dialog (`router.back()`, then `router.refresh()`) or,
 * with "Keep open for another", clears amount and note and stays.
 * `variant="inline"` is the in-place editor of a transactions-list row: no card, a compact amount, the footer outside
 * the form (`footerStart` holds the Delete form and the "Open as page" link), Cancel calls `onCancel`, and a result
 * with `ok` calls `onSaved(message)` (the inline update actions return form state instead of redirecting). Its ids
 * carry `idPrefix` so they cannot clash with the Add dialog opened over the list; the posted names are unchanged.
 * The dialog's ids carry `idPrefix` too, "add-" by default: the floating Add button and N open it over any page,
 * including the full edit pages (entry, transfer, repeating entry), whose forms use the plain ids.
 *
 * The category picker ends with "+ New category" (creates one of the current kind through `categoryAction` and
 * selects it, without leaving the form) and "Manage categories" (a link to /categories that first saves what was
 * typed as a draft under `draftKey` in sessionStorage; the next form opened with the same key in this tab restores
 * it once). Switching between Transfer and Expense / Income keeps the typed amount.
 */
export function EntryForm({
  wallets,
  categories,
  initial,
  today,
  transactionAction,
  transferAction,
  returnTo,
  submitLabel,
  canTransfer,
  variant = "page",
  idPrefix = variant === "dialog" ? "add-" : "",
  onCancel,
  onSaved,
  footerStart,
  categoryAction = createCategoryFromEntryAction,
  draftKey,
  repeat,
  tags = [],
  kindHrefs,
}: {
  wallets: WalletOption[];
  categories: CategoryOption[];
  initial: EntryInitialValues;
  /**
   * The user's today (`todayInZone(user.timeZone)` on the server), for the Today / Yesterday pills and the date
   * picker; passed in so it is in the account's zone and SSR and the browser agree.
   */
  today: string;
  transactionAction?: Action;
  transferAction?: Action;
  returnTo: string;
  /** Overrides the "Add expense" / "Add transfer"… label, e.g. "Save changes" when editing. */
  submitLabel?: string;
  /** False when fewer than two wallets can take part in a transfer. */
  canTransfer: boolean;
  variant?: "page" | "dialog" | "inline";
  /** Prefix for every element id (not for the field names), e.g. "edit-42-". Default "add-" in a dialog, else none. */
  idPrefix?: string;
  /** Inline: the Cancel button. */
  onCancel?: () => void;
  /** Inline: called with the action's message after a successful save. */
  onSaved?: (message?: string) => void;
  /** Inline: shown at the start of the footer (outside the form, so it may hold its own <form>). */
  footerStart?: ReactNode;
  /** "+ New category": creates a category (`kind`, `name`). Defaults to `createCategoryFromEntryAction`. */
  categoryAction?: CategoryAction;
  /**
   * The sessionStorage key of this form's draft ("Manage categories" saves it, the next mount with the same key
   * restores it). The Add form (dialog and page) shares "new"; the edit pages use their entry. Defaults to `idPrefix`
   * for the inline editor and to no draft otherwise.
   */
  draftKey?: string;
  /**
   * The Add form only: offer "Repeat" for an expense / income (posts `frequency`, `interval`, `endDate`; see
   * `createTransactionAction`). `frequency` preselects it (the "New" button of /recurring); default Never.
   */
  repeat?: { frequency?: Frequency | "never" };
  /** The user's tags, offered by the Tags field (expense / income). Empty: the field still takes typed names. */
  tags?: readonly TagOption[];
  /**
   * Full pages: the kind switch without JavaScript, a link per kind to the same page with `?kind=` (`kindSwitchHrefs`).
   * Ticking a radio cannot swap the form's fields without scripts, so the radios are hidden then and these links show.
   */
  kindHrefs?: Partial<Record<EntryKind, string>>;
}) {
  const router = useRouter();
  const closeDialog = useCloseDialog();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const isDialog = variant === "dialog";
  const isInline = variant === "inline";
  const pid = (name: string) => `${idPrefix}${name}`;

  const kinds: EntryKind[] = [
    ...(transactionAction ? (["expense", "income"] as const) : []),
    ...(transferAction ? (["transfer"] as const) : []),
  ];

  // Called with the result, not from the effect below: the refreshed list comes with it, and a row that the save moved
  // to another day or month is gone from its place by then.
  const inlineSaved = isInline ? ({ message }: FormState) => onSaved?.(message) : undefined;
  const [txState, txFormAction, txPending] = useActionDone(transactionAction ?? noop, inlineSaved);
  const [trState, trFormAction, trPending] = useActionDone(transferAction ?? noop, inlineSaved);

  const activeWallets = wallets.filter((w) => !w.archived);
  const firstWallet = (activeWallets[0] ?? wallets[0])?.id;

  // The choices below are React state, so they survive the remount after a refused save. A first render that already
  // carries a result (a refused save without JavaScript: the server renders the page with it) starts from the values
  // that were sent, never from `initial`, so the page shows what was submitted next to the error about it.
  const sent = trState.values ?? txState.values;
  const sentKind: EntryKind | undefined = trState.values
    ? "transfer"
    : txState.values?.kind === "expense" || txState.values?.kind === "income"
      ? txState.values.kind
      : undefined;
  const sentWallet = (name: string) => {
    const id = sent?.[name];
    return id !== undefined && wallets.some((w) => String(w.id) === id) ? id : undefined;
  };

  const [kind, setKind] = useState<EntryKind>(() =>
    sentKind && kinds.includes(sentKind) ? sentKind : kinds.includes(initial.kind) ? initial.kind : kinds[0],
  );
  const [walletId, setWalletId] = useState(() => sentWallet("walletId") ?? String(initial.walletId ?? firstWallet ?? ""));
  const [categoryId, setCategoryId] = useState(() => (sent ? (sent.categoryId ?? "") : String(initial.categoryId ?? "")));
  const initialFrom =
    initial.fromWalletId ??
    initial.walletId ??
    (activeWallets.find((w) => w.id !== initial.toWalletId) ?? activeWallets[0] ?? wallets[0])?.id;
  const [fromWalletId, setFromWalletId] = useState(() => sentWallet("fromWalletId") ?? String(initialFrom ?? ""));
  const [toWalletId, setToWalletId] = useState(
    () =>
      sentWallet("toWalletId") ??
      String(initial.toWalletId ?? activeWallets.find((w) => w.id !== initialFrom)?.id ?? ""),
  );
  const [date, setDate] = useState(() => sent?.date ?? initial.date);
  // Repeat (Add form only), likewise.
  const echoed = txState.values ?? {};
  const [frequency, setFrequency] = useState<Frequency | "never">(() =>
    isFrequency(echoed.frequency) ? echoed.frequency : (repeat?.frequency ?? "never"),
  );
  const [every, setEvery] = useState(() => echoed.interval ?? "1");
  const [endDate, setEndDate] = useState(() => echoed.endDate ?? "");
  const [keepOpen, setKeepOpen] = useState(false);
  const draft = draftKey ?? (isInline ? idPrefix : undefined);
  // Categories made with "+ New category" since the page was rendered; the refreshed props bring them too (deduped).
  const [created, setCreated] = useState<CategoryOption[]>([]);
  const allCategories = [...categories, ...created.filter((c) => !categories.some((p) => p.id === c.id))];
  // The pill of a category just created, focused once the picker has remounted with it checked. An effect, not a
  // requestAnimationFrame: the update runs inside the action's transition, which need not have committed by the next
  // frame (in Firefox and WebKit it often had not), so the callback found no pill and focus was lost.
  const focusCreated = useRef<number | null>(null);
  useEffect(() => {
    const id = focusCreated.current;
    if (id === null) return;
    const pill = formRef.current?.querySelector<HTMLInputElement>(`input[name="categoryId"][value="${id}"]`);
    if (!pill) return;
    focusCreated.current = null;
    pill.focus();
  });
  // Bumped to remount the form with a restored draft.
  const [remount, setRemount] = useState(0);
  // Defaults for the uncontrolled fields (amount, note…) that win over the echoed / initial values, for one form
  // instance only (`key`): the amount carried across a kind switch, or a restored draft. The next action result
  // remounts the form under another key, and its own values apply again.
  const [carried, setCarried] = useState<{ key: string; values: Partial<Record<DraftField, string>> } | null>(null);
  const formKey = `${stateId(txState)}-${stateId(trState)}-${remount}`;
  const carry = carried?.key === formKey ? carried.values : {};

  const isTransfer = kind === "transfer";
  const state = isTransfer ? trState : txState;
  const pending = isTransfer ? trPending : txPending;
  const err = state.fieldErrors ?? {};
  const v = state.values ?? {};
  const fieldDefault = (field: "amount" | "receivedAmount" | "note" | "tags") => carry[field] ?? v[field] ?? initial[field];

  // A draft saved by "Manage categories" comes back once, on the next mount with the same key (then it is gone).
  // Read after mount: sessionStorage does not exist on the server.
  useEffect(() => {
    if (!draft) return;
    const restored = sanitizeDraft(takeEntryDraft(draft), {
      kinds,
      walletIds: wallets.map((w) => w.id),
      categories,
      now: Date.now(),
    });
    if (!restored) return;
    const d = restored.values;
    /* eslint-disable react-hooks/set-state-in-effect -- applied once, from storage that only exists in the browser */
    setKind(restored.kind);
    if (d.walletId) setWalletId(d.walletId);
    setCategoryId(d.categoryId ?? "");
    if (d.fromWalletId) setFromWalletId(d.fromWalletId);
    if (d.toWalletId) setToWalletId(d.toWalletId);
    if (d.date) setDate(d.date);
    setCarried({ key: `${stateId(txState)}-${stateId(trState)}-1`, values: d });
    setRemount(1);
    /* eslint-enable react-hooks/set-state-in-effect */
    // Once, on mount: later prop changes must not re-read storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function saveDraft() {
    if (draft) saveEntryDraft(draft, kind, formRef.current);
  }

  // After each action result: close / clear on success, else move focus to the first invalid control (the form
  // remounted, so focus would otherwise be lost to <body>, outside the dialog).
  // Each result is handled once, also when switching kinds brings an older result back into `state`.
  const handled = useRef(new WeakSet<FormState>([initialFormState]));
  /** The tags of the last submitted expense / income, kept for the next entry after a "Keep open" save. */
  const submittedTags = useRef("");
  // Set when a "Keep open" save remounts the form with the kept tags: the amount of the remounted form takes the focus.
  // Declared before the result effect below, so it only acts on the render after the one that set it.
  const focusAmountNext = useRef(false);
  useEffect(() => {
    if (!focusAmountNext.current) return;
    focusAmountNext.current = false;
    (formRef.current?.elements.namedItem("amount") as HTMLInputElement | null)?.focus();
  });
  useEffect(() => {
    if (handled.current.has(state)) return;
    handled.current.add(state);
    const form = formRef.current;
    if (state.ok) {
      if (isInline) return;
      if (keepOpen) {
        // The next entry starts without Repeat, so a second save cannot make a second rule by accident.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to the action's result, once
        setFrequency("never");
        // Its tags stay (a run of holiday expenses shares them); the amount and note are cleared.
        // The form has already remounted empty; remount it once more with the tags as the field's default.
        if (submittedTags.current.trim()) {
          const next = remount + 1;
          setCarried({ key: `${stateId(txState)}-${stateId(trState)}-${next}`, values: { tags: submittedTags.current } });
          setRemount(next);
          focusAmountNext.current = true;
        } else {
          (form?.elements.namedItem("amount") as HTMLInputElement | null)?.focus();
        }
      } else {
        // Refresh once the page behind is back, so it shows the new entry (back() is asynchronous).
        window.addEventListener("popstate", () => router.refresh(), { once: true });
        closeDialog();
      }
      return;
    }
    const invalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target =
      invalid?.getAttribute("role") === "radiogroup"
        ? (invalid.querySelector<HTMLElement>("input:checked") ?? invalid.querySelector<HTMLElement>("input"))
        : invalid;
    target?.focus();
  }, [state, keepOpen, router, closeDialog, isInline, remount, txState, trState]);

  const byId = (id: string) => wallets.find((w) => String(w.id) === id);
  const wallet = byId(walletId);
  const from = byId(fromWalletId);
  const to = byId(toWalletId);
  const crossCurrency = Boolean(from && to && from.currency !== to.currency);
  const kindCategories = allCategories.filter((c) => c.kind === kind);

  const transferBlocked = isTransfer && !canTransfer;
  // Expense / income needs a category of that kind; without one the picker becomes an empty state.
  const noCategories = !isTransfer && kindCategories.length === 0;
  const canSubmit = !transferBlocked && !noCategories;
  const label = submitLabel ?? `Add ${KIND_LABEL[kind].toLowerCase()}`;

  const yesterday = addDays(today, -1);
  const otherDate = date !== today && date !== yesterday;

  function changeKind(next: EntryKind) {
    if (next === kind) return;
    setKind(next);
    // The amount (and note) input belongs to the kind's branch of the form, so switching between Transfer and
    // Expense / Income mounts a new one: carry what is typed over as its default.
    const field = (name: string) => {
      const el = formRef.current?.elements.namedItem(name);
      return el instanceof HTMLInputElement ? el.value : undefined;
    };
    const typed = { amount: field("amount"), note: field("note"), tags: field("tags") };
    setCarried({
      key: formKey,
      values: {
        ...carry,
        ...(typed.amount !== undefined && { amount: typed.amount }),
        ...(typed.note !== undefined && { note: typed.note }),
        ...(typed.tags !== undefined && { tags: typed.tags }),
      },
    });
    // Categories belong to one kind; keep the choice only if it still fits.
    if (!allCategories.some((c) => String(c.id) === categoryId && c.kind === next)) setCategoryId("");
    // Carry the chosen wallet over as the transfer source and back.
    if (next === "transfer" && walletId) {
      setFromWalletId(walletId);
      if (toWalletId === walletId) setToWalletId(String(activeWallets.find((w) => String(w.id) !== walletId)?.id ?? ""));
    } else if (kind === "transfer" && fromWalletId) {
      setWalletId(fromWalletId);
    }
  }

  const form = (
    <form
      id={formId}
      ref={formRef}
      key={formKey}
      action={isTransfer ? trFormAction : txFormAction}
      onSubmit={(e) => {
        const tagsInput = e.currentTarget.elements.namedItem("tags");
        submittedTags.current = tagsInput instanceof HTMLInputElement ? tagsInput.value : "";
      }}
      className={isInline ? "space-y-4" : "space-y-6"}
      noValidate
    >
      <input type="hidden" name="returnTo" value={returnTo} />
      {isDialog && <input type="hidden" name="mode" value="dialog" />}
      {!state.ok && <FormError message={state.message} />}

      {kinds.length > 1 && (
        <Segmented
          name="kind"
          aria-label="Type"
          options={kinds.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
          value={kind}
          onChange={(k) => changeKind(k as EntryKind)}
          fullWidth
          // Hidden without scripts when the links below stand in (its checked radio still posts `kind`).
          className={cn("w-full sm:w-auto", kindHrefs && "noscript:hidden!")}
        />
      )}
      {kinds.length > 1 && kindHrefs && (
        <nav aria-label="Type" className="hidden noscript:grid w-full auto-cols-fr grid-flow-col gap-1 rounded-full bg-surface-muted p-1 sm:w-auto">
          {kinds.map((k) => (
            <Link
              key={k}
              href={kindHrefs[k] ?? "#"}
              prefetch={false}
              aria-current={k === kind ? "page" : undefined}
              className={cn(
                "flex h-9 items-center justify-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors",
                "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                k === kind ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {KIND_LABEL[k]}
            </Link>
          ))}
        </nav>
      )}
      {kinds.length === 1 && kind !== "transfer" && <input type="hidden" name="kind" value={kind} />}

      {transferBlocked ? (
        <div className="rounded-2xl border border-dashed border-border-strong px-4 py-6 text-center text-sm text-muted-foreground">
          <p>A transfer needs at least two active wallets.</p>
          <Link href="/wallets/new" className="mt-2 inline-block font-medium text-accent-hover hover:underline">
            Create another wallet
          </Link>
        </div>
      ) : isTransfer ? (
        <>
          <div className="grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
            <div className="space-y-1.5">
              <label htmlFor={pid("fromWalletId")} className={sectionLabel}>
                From
              </label>
              <Select
                id={pid("fromWalletId")}
                name="fromWalletId"
                value={fromWalletId}
                onChange={(e) => setFromWalletId(e.target.value)}
                error={err.fromWalletId}
              >
                <WalletSelectOptions wallets={wallets} />
              </Select>
              <FieldError id={pid("fromWalletId")}>{err.fromWalletId}</FieldError>
            </div>
            <span aria-hidden="true" className="hidden h-11 items-center text-lg text-muted-foreground sm:flex">
              →
            </span>
            <div className="space-y-1.5">
              <label htmlFor={pid("toWalletId")} className={sectionLabel}>
                To
              </label>
              <Select
                id={pid("toWalletId")}
                name="toWalletId"
                value={toWalletId}
                onChange={(e) => setToWalletId(e.target.value)}
                error={err.toWalletId}
              >
                {!toWalletId && <option value="">Choose a wallet</option>}
                <WalletSelectOptions wallets={wallets} disabledId={fromWalletId} />
              </Select>
              <FieldError id={pid("toWalletId")}>{err.toWalletId}</FieldError>
            </div>
          </div>
          <div className="space-y-2">
            <div className={cn("grid gap-4", crossCurrency && "sm:grid-cols-2")}>
              <BigAmount
                id={pid("amount")}
                name="amount"
                compact={isInline}
                label="Sent"
                currency={from?.currency}
                currencyText={from?.currency ?? ""}
                defaultValue={fieldDefault("amount")}
                error={err.amount}
                autoFocus={isDialog}
              />
              {crossCurrency && (
                <BigAmount
                  id={pid("receivedAmount")}
                  name="receivedAmount"
                  compact={isInline}
                  label="Received"
                  currency={to?.currency}
                  currencyText={to?.currency ?? ""}
                  defaultValue={fieldDefault("receivedAmount")}
                  error={err.receivedAmount}
                />
              )}
            </div>
            {crossCurrency && (
              <p className="text-sm text-muted-foreground">
                Different currencies, so enter what actually arrived. No rate is applied for you.
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          <BigAmount
            id={pid("amount")}
            name="amount"
            compact={isInline}
            label="Amount"
            currency={wallet?.currency}
            currencyText={wallet ? `${wallet.currency} · from ${wallet.name}` : ""}
            defaultValue={fieldDefault("amount")}
            error={err.amount}
            autoFocus={isDialog}
          />

          <div className="space-y-2">
            <p id={pid("categoryId-label")} className={sectionLabel}>
              Category
            </p>
            {noCategories && (
              <p className="text-sm text-muted-foreground">
                You have no {kind} categories yet. Add one to record {kind === "expense" ? "an expense" : "income"}.
              </p>
            )}
            <div className="flex flex-wrap items-start gap-2">
              {!noCategories && (
                <PillPicker
                  // A new kind has other categories, and a created one must show checked: remount.
                  key={`${kind}-${created.length}`}
                  id={pid("categoryId")}
                  name="categoryId"
                  aria-labelledby={pid("categoryId-label")}
                  required
                  options={kindCategories.map((c) => ({
                    value: String(c.id),
                    label: c.color ? (
                      <>
                        <GroupDot color={c.color} className="mr-1.5" />
                        {c.name}
                      </>
                    ) : (
                      c.name
                    ),
                  }))}
                  defaultValue={categoryId}
                  onChange={setCategoryId}
                  error={err.categoryId}
                />
              )}
              <NewCategoryInline
                key={kind}
                kind={kind === "income" ? "income" : "expense"}
                action={categoryAction}
                idPrefix={idPrefix}
                pillClassName={cn(dashedPill, focusRing)}
                onCreated={(c) => {
                  focusCreated.current = c.id;
                  setCreated((list) => [...list, c]);
                  setCategoryId(String(c.id));
                }}
              />
              {/* Leaves the form: what was typed is kept as a draft and comes back when this form opens again. */}
              <Link href="/categories" onClick={saveDraft} className={cn(dashedPill, focusRing)}>
                Manage categories
              </Link>
            </div>
          </div>

          <div className="space-y-2">
            <p id={pid("walletId-label")} className={sectionLabel}>
              Wallet
            </p>
            <PillPicker
              id={pid("walletId")}
              name="walletId"
              aria-labelledby={pid("walletId-label")}
              required
              options={wallets.map((w) => ({
                value: String(w.id),
                label: (
                  <span>
                    {w.archived ? `${w.name} (archived)` : w.name}
                    {w.groupName && <span className="font-normal text-muted-foreground"> · {w.groupName}</span>}
                  </span>
                ),
              }))}
              defaultValue={walletId}
              onChange={setWalletId}
              error={err.walletId}
            />
          </div>
        </>
      )}

      {!transferBlocked && (
        <>
          <div className="space-y-2">
            <p id={pid("date-label")} className={sectionLabel}>
              Date
            </p>
            <div role="group" aria-labelledby={pid("date-label")} className="flex flex-wrap items-center gap-2">
              {[
                { value: today, label: "Today" },
                { value: yesterday, label: "Yesterday" },
              ].map((d) => (
                <button
                  key={d.label}
                  type="button"
                  aria-pressed={date === d.value}
                  onClick={() => setDate(d.value)}
                  // Without JavaScript they do nothing: the picker's native date input stands in for all three.
                  className={cn(pillClasses({ selected: date === d.value, error: Boolean(err.date) }), focusRing, "noscript:hidden!")}
                >
                  {d.label}
                </button>
              ))}
              {/* The picker owns the field posting `date` (see DatePicker); the pills above set the same value. */}
              <DatePicker
                id={pid("date")}
                name="date"
                today={today}
                required
                value={date}
                onChange={setDate}
                error={err.date}
                fieldLabel="Date"
                aria-label={otherDate ? `Date: ${formatDate(date)}. Choose another date` : "Choose another date"}
                triggerClassName={cn(pillClasses({ selected: otherDate, error: Boolean(err.date) }), focusRing, "tabular-nums")}
                display={
                  <>
                    <CalendarIcon className="size-4 shrink-0" />
                    <span>{otherDate ? formatDate(date) : "Other date"}</span>
                  </>
                }
              />
            </div>
            <FieldError id={pid("date")}>{err.date}</FieldError>
          </div>

          {repeat && !isTransfer && (
            <RepeatFields
              pid={pid}
              frequency={frequency}
              onFrequency={setFrequency}
              every={every}
              onEvery={setEvery}
              endDate={endDate}
              onEndDate={setEndDate}
              startDate={date}
              today={today}
              errors={err}
            />
          )}

          <div className="space-y-1.5">
            <label htmlFor={pid("note")} className="sr-only">
              Note
            </label>
            <Input
              id={pid("note")}
              name="note"
              maxLength={500}
              placeholder="Note (optional)"
              autoComplete="off"
              defaultValue={fieldDefault("note")}
              error={err.note}
            />
            <FieldError id={pid("note")}>{err.note}</FieldError>
          </div>

          {!isTransfer && (
            <TagsField id={pid("tags")} defaultValue={fieldDefault("tags") ?? ""} options={tags} error={err.tags} />
          )}
        </>
      )}

      {variant === "page" && (
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <Link href={returnTo} className={buttonClasses({ variant: "secondary" })}>
            Cancel
          </Link>
          {canSubmit && <SubmitButton pendingLabel="Saving…">{label}</SubmitButton>}
        </div>
      )}
    </form>
  );

  if (variant === "page") {
    return (
      <Card>
        <CardBody>{form}</CardBody>
      </Card>
    );
  }

  if (isInline) {
    // Like the dialog, the footer sits outside the keyed <form>: it holds the Delete form (forms cannot nest).
    return (
      <div className="space-y-4">
        {form}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{footerStart}</div>
          <div className="ml-auto flex gap-2">
            <Button variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
            {canSubmit && (
              <Button type="submit" form={formId} pending={pending}>
                {pending ? "Saving…" : label}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // The dialog's footer sits outside the keyed <form> (its submit button joins it through `form=`), so the
  // "Keep open" choice and the status line survive the remount after each save.
  return (
    <div className="space-y-5">
      {form}
      {/* From `sm` the footer stays at the bottom of the dialog's scrolling body, so Add is in view however long the
          form is. The negative margins and the negative `bottom` cancel that body's padding (a sticky box is held
          inside the padding, not at the edge). On a phone the footer is three stacked rows, too tall to pin over a
          sheet. */}
      <div className="space-y-3 border-t border-border pt-4 sm:sticky sm:-bottom-7 sm:z-10 sm:-mx-7 sm:-mb-7 sm:bg-surface sm:px-7 sm:pb-7">
        <p role="status" className={cn("text-sm font-medium text-income", !state.ok && "sr-only")}>
          {state.ok ? state.message : ""}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground sm:min-h-0">
            <input
              type="checkbox"
              checked={keepOpen}
              onChange={(e) => setKeepOpen(e.target.checked)}
              className="size-4 shrink-0 accent-accent"
            />
            Keep open for another
          </label>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="secondary" onClick={closeDialog}>
              Cancel
            </Button>
            {canSubmit && (
              <Button type="submit" form={formId} pending={pending}>
                {pending ? "Saving…" : label}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const FREQUENCY_LABEL: Record<Frequency | "never", string> = {
  never: "Never",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

/**
 * The Add form's "Repeat": one row (label + select) while it is Never; any other choice adds "Every N <unit>", an
 * optional end date and, when the entry's date is in the past, how many more entries saving will add up to today.
 * Posts `frequency`, `interval` and `endDate` (no end date posts nothing). Without JavaScript only the select is there
 * (every 1, no end), unless the page preselected a frequency.
 */
function RepeatFields({
  pid,
  frequency,
  onFrequency,
  every,
  onEvery,
  endDate,
  onEndDate,
  startDate,
  today,
  errors,
}: {
  pid: (name: string) => string;
  frequency: Frequency | "never";
  onFrequency: (value: Frequency | "never") => void;
  every: string;
  onEvery: (value: string) => void;
  endDate: string;
  onEndDate: (value: string) => void;
  startDate: string;
  today: string;
  errors: Partial<Record<string, string>>;
}) {
  const on = frequency !== "never";
  const n = /^\d{1,2}$/.test(every.trim()) && Number(every) >= 1 ? Number(every) : null;
  const more =
    on && n !== null
      ? countOccurrencesAfter({ frequency, interval: n, startDate, endDate: endDate || null }, startDate, today)
      : 0;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={pid("frequency")} className={sectionLabel}>
          Repeat
        </label>
        <Select
          id={pid("frequency")}
          name="frequency"
          value={frequency}
          onChange={(e) => onFrequency(e.target.value as Frequency | "never")}
          error={errors.frequency}
          className="w-auto! min-w-32"
        >
          {(Object.keys(FREQUENCY_LABEL) as (Frequency | "never")[]).map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABEL[f]}
            </option>
          ))}
        </Select>
        {on && (
          <>
            <span className="inline-flex items-center gap-2 text-sm text-foreground">
              <label htmlFor={pid("interval")}>Every</label>
              <Input
                id={pid("interval")}
                name="interval"
                inputMode="numeric"
                autoComplete="off"
                maxLength={2}
                value={every}
                onChange={(e) => onEvery(e.target.value)}
                error={errors.interval}
                className="w-14! text-center tabular-nums"
                aria-describedby={pid("interval-unit")}
              />
              <span id={pid("interval-unit")}>{unitLabel(frequency, n ?? 2)}</span>
            </span>
            <span className="inline-flex items-center gap-2 text-sm text-foreground">
              <span id={pid("endDate-label")}>Until</span>
              <DatePicker
                id={pid("endDate")}
                name="endDate"
                today={today}
                allowEmpty
                value={endDate}
                onChange={onEndDate}
                error={errors.endDate}
                placeholder="No end date"
                aria-label={endDate ? `Until ${formatDate(endDate)}. Choose another end date` : "End date (optional)"}
                fieldLabel="End date (optional)"
                className="w-40"
              />
            </span>
          </>
        )}
      </div>
      <FieldError id={pid("frequency")}>{errors.frequency}</FieldError>
      <FieldError id={pid("interval")}>{errors.interval}</FieldError>
      <FieldError id={pid("endDate")}>{errors.endDate}</FieldError>
      {more > 0 && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          The date is in the past: saving also adds {more === 1 ? "1 more entry" : `${more} more entries`} for the
          dates up to today.
        </p>
      )}
    </div>
  );
}

async function noop(state: FormState): Promise<FormState> {
  return state;
}
