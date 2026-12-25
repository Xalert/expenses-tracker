"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useActionState,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
import { useSayRefused } from "@/components/ui/expandable-row";
import { nothingFocused } from "@/components/ui/focus";
import { Notice } from "@/components/ui/page-notice";
import { CalendarIcon } from "@/components/ui/picker-icons";
import { useHydrated } from "@/components/ui/use-hydrated";
import { useLateAnswer } from "@/components/ui/use-late-answer";
import { useToday } from "@/components/ui/use-today";
import { GroupDot } from "@/components/wallets/group-dot";
import { OUTDATED_MESSAGE } from "@/lib/action-failure";
import { cn } from "@/lib/cn";
import { addDays, formatDate } from "@/lib/dates";
import { initialFormState, type FormState } from "@/lib/form";
import { LOST_MESSAGE, refreshWhenAnswered, refusalOf, withLostAnswer } from "@/lib/lost-answer";
import { countOccurrencesAfter, isFrequency, unitLabel, type Frequency } from "@/lib/recurrence";
import {
  ONE_ENTRY_FIELDS,
  draftValues,
  draftWasSaved,
  readEntryDraft,
  sanitizeDraft,
  saveEntryDraft,
  takeEntryDraft,
  type EntryDraft,
} from "./entry-draft";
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

function walletLabel(w: WalletOption) {
  return `${w.name} (${w.currency})${w.archived ? " — archived" : ""}`;
}

/** What is said of a refused save once the form has gone on to another entry, or is gone: it names the one that was sent. */
function refusedEntry(refusal: FormState): string {
  const { kind = "transfer", amount } = refusal.values ?? {}; // only the form that edits a transfer posts no kind
  return refusalOf([`The ${kind}${amount ? ` of ${amount}` : ""}`, "saved"], refusal);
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
 * with `ok` calls `onSaved` (the inline update actions return form state instead of redirecting). Its ids
 * carry `idPrefix` so they cannot clash with the Add dialog opened over the list; the posted names are unchanged.
 * The dialog's ids carry `idPrefix` too, "add-" by default: the floating Add button and N open it over any page,
 * including the full edit pages (entry, transfer, repeating entry), whose forms use the plain ids.
 *
 * The category picker ends with "+ New category" (creates one of the current kind through `categoryAction` and
 * selects it, without leaving the form) and "Manage categories" (a link to /categories that first saves what was
 * typed as a draft under `draftKey` in sessionStorage; the next form opened with the same key in this tab restores
 * it once). Switching between Transfer and Expense / Income keeps the typed amount.
 *
 * An answer can come late, when the user has begun the next entry, switched the kind, gone to another control or closed
 * the form. It then takes nothing that was typed since and no focus, and a refusal names the entry it is about and stands
 * until it is dismissed: in the form, and once that is gone under its row or over the page.
 */
export function EntryForm({
  wallets,
  categories,
  initial,
  today: pageToday,
  timeZone,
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
  asked,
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
  /** The user's zone: with it, "Today" goes on to the next day in a form that is left open over midnight. */
  timeZone?: string | null;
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
  /** Inline: called with the action's message after a successful save; `open` false when the form has been closed since. */
  onSaved?: (message: string | undefined, open: boolean) => void;
  /** Inline: shown at the start of the footer (outside the form, so it may hold its own <form>). */
  footerStart?: ReactNode;
  /** "+ New category": creates a category (`kind`, `name`). Defaults to `createCategoryFromEntryAction`. */
  categoryAction?: CategoryAction;
  /**
   * The sessionStorage key of this form's draft ("Manage categories" saves it, the next mount with the same key
   * restores it), with the user's id in it: the storage outlives signing out. None: no draft.
   */
  draftKey?: string;
  /**
   * What the form was opened for, when a link asks for a kind ("Income" on a wallet's page), as a key. It then takes only
   * a draft of a form opened the same way; another one waits for the next form that was opened for nothing in particular.
   */
  asked?: string;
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

  const [keepOpen, setKeepOpen] = useState(false);
  /** The names of the fields the user has changed since the last submit. */
  const changed = useRef(new Set<string>());
  /** Where the focus was once the save had been sent. */
  const focusAtSubmit = useRef<Element | null>(null);
  const sayRefused = useSayRefused();
  const { isOpen, refused, shown } = useLateAnswer<FormState>((refusal) => sayRefused(refusedEntry(refusal)));
  /** A save got no answer: the entry may be stored, and the page behind the form does not show it. */
  const unsure = useRef(false);
  /** The draft was made while a save ran, of the entry that was being saved. */
  const draftOfSave = useRef(false);
  useEffect(
    () => () => {
      if (unsure.current) void refreshWhenAnswered(router.refresh);
    },
    [router],
  );

  /** The save has gone through. */
  function saved() {
    if (draftKey && draftOfSave.current) draftWasSaved(draftKey, keepOpen ? changed.current : new Set());
  }

  // Once the scripts run, an answer that never comes is a message on the form. The form in the page's HTML keeps the
  // bare Server Action: only that one posts without scripts, or before they have loaded.
  const hydrated = useHydrated();
  const answered = (action: Action = noop): Action =>
    hydrated
      ? async (prev, formData) => {
          let result: FormState;
          try {
            result = await withLostAnswer(action)(prev, formData);
          } catch (redirected) {
            // Only `redirect()` gets here: saved, and the page is on its way to where it leads.
            saved();
            throw redirected;
          }
          // From here and not from the effect below, which does not run when the form is gone: closed since, or in a row
          // that the save moved to another day or month (the refreshed list comes with the result).
          if (result.ok) {
            saved();
            if (isInline) onSaved?.(result.message, isOpen());
          } else {
            refused(result);
            if (result.message === LOST_MESSAGE) {
              unsure.current = true;
              if (!isOpen()) void refreshWhenAnswered(router.refresh);
            }
          }
          return result;
        }
      : action;
  const [txState, txFormAction, txPending] = useActionState(answered(transactionAction), initialFormState);
  const [trState, trFormAction, trPending] = useActionState(answered(transferAction), initialFormState);

  const activeWallets = wallets.filter((w) => !w.archived);
  const firstWallet = (activeWallets[0] ?? wallets[0])?.id;

  // The entry being edited, as the form knows it to be stored (the Add form, which takes every kind, has none).
  const storedNow = transactionAction && transferAction ? undefined : JSON.stringify(initial);
  const [stored, setStored] = useState(storedNow);
  const usableDraft = () =>
    draftKey
      ? sanitizeDraft(readEntryDraft(draftKey), {
          kinds,
          walletIds: wallets.map((w) => w.id),
          categories,
          now: Date.now(),
          stored,
          asked,
        })
      : null;
  // A form that mounts in the browser (the dialog, an open row, a page reached by a link) starts from the draft that
  // "Manage categories" kept. The server cannot read it: a page it rendered applies it after mount, below.
  const [draft] = useState(() => (hydrated ? usableDraft() : null));

  // The choices below are React state. A first render that already carries a result (a refused save without JavaScript:
  // the server renders the page with it) starts from the values that were sent, never from `initial`, so the page shows
  // what was submitted next to the error about it.
  const posted = trState.values ? trState : txState.values ? txState : null;
  const sent = posted?.values ?? draft?.values;
  const sentKind = (posted ? posted.values!.kind : draft?.kind) as EntryKind | undefined;
  const sentWallet = (name: "walletId" | "fromWalletId" | "toWalletId") => {
    const id = sent?.[name];
    return id !== undefined && wallets.some((w) => String(w.id) === id) ? id : undefined;
  };

  const [kind, setKind] = useState<EntryKind>(() =>
    sentKind && kinds.includes(sentKind) ? sentKind : kinds.includes(initial.kind) ? initial.kind : kinds[0],
  );
  // Sent as another kind than the fields were for (the switch does nothing before the scripts have loaded), the wallet that
  // was chosen is carried over, as `changeKind` does.
  const [walletId, setWalletId] = useState(
    () => sentWallet("walletId") ?? sentWallet("fromWalletId") ?? String(initial.walletId ?? firstWallet ?? ""),
  );
  const [categoryId, setCategoryId] = useState(() => (sent ? (sent.categoryId ?? "") : String(initial.categoryId ?? "")));
  const initialFrom =
    initial.fromWalletId ??
    initial.walletId ??
    (activeWallets.find((w) => w.id !== initial.toWalletId) ?? activeWallets[0] ?? wallets[0])?.id;
  const [fromWalletId, setFromWalletId] = useState(
    () => sentWallet("fromWalletId") ?? sentWallet("walletId") ?? String(initialFrom ?? ""),
  );
  const [chosenTo, setChosenTo] = useState(() => {
    const to = String(initial.toWalletId ?? "");
    return sentWallet("toWalletId") ?? (to && to !== fromWalletId ? to : otherWallet(fromWalletId));
  });
  // One wallet cannot be on both sides. While From is on it, To has no choice (and gets it back when From moves on).
  const toWalletId = chosenTo === fromWalletId ? "" : chosenTo;
  const [date, setDate] = useState(() => sent?.date ?? initial.date);
  // Repeat (Add form only), likewise.
  const [frequency, setFrequency] = useState<Frequency | "never">(() =>
    sent?.frequency === undefined ? (repeat?.frequency ?? "never") : isFrequency(sent.frequency) ? sent.frequency : "never",
  );
  const [every, setEvery] = useState(() => sent?.interval ?? "1");
  const [endDate, setEndDate] = useState(() => sent?.endDate ?? "");
  // The text fields keep what is typed themselves; this is what one starts with when it is mounted (switching the kind
  // mounts other ones).
  const [texts, setTexts] = useState<EntryDraft["values"]>(() => ({
    amount: initial.amount,
    receivedAmount: initial.receivedAmount,
    note: initial.note,
    tags: initial.tags,
    ...sent,
  }));
  // Categories made with "+ New category" since the page was rendered; the refreshed props bring them too (deduped).
  const [created, setCreated] = useState<CategoryOption[]>([]);
  const allCategories = [...categories, ...created.filter((c) => !categories.some((p) => p.id === c.id))];
  // A category just created: once the picker has remounted with it, the focus that was in the name field (or on a pill)
  // goes to the pill that is checked, unless the user is in another field by now. An effect, not a
  // requestAnimationFrame: the update runs inside the action's transition, which need not have committed by the next
  // frame (in Firefox and WebKit it often had not), so the callback found no pill and focus was lost.
  const justCreated = useRef<number | null>(null);
  useEffect(() => {
    if (justCreated.current === null) return;
    const pill = (which: string) => formRef.current?.querySelector<HTMLInputElement>(`input[name="categoryId"]${which}`);
    if (!pill(`[value="${justCreated.current}"]`)) return;
    justCreated.current = null;
    if (nothingFocused()) pill(":checked")?.focus();
  });

  const isTransfer = kind === "transfer";
  // Refusals that say nothing about the fields any more: the user has dismissed them, or another entry has been sent since.
  const [over, setOver] = useState<readonly FormState[]>([]);
  const result = isTransfer ? trState : txState;
  const state = over.includes(result) ? initialFormState : result;
  // Refusals of an entry that the form did not show as it was sent any more when they came: the kind had been switched, or
  // the next entry begun. Also a first render's, when the kind was switched before the scripts had loaded.
  const [overtaken, setOvertaken] = useState<readonly FormState[]>(() => (posted && posted !== result ? [posted] : []));
  // The fields that had been changed by the time of the last refusal: what is wrong with the older value is not said of them.
  const [retyped, setRetyped] = useState<ReadonlySet<string>>(() => new Set());
  // One save at a time, also after a switch of the kind: which fields belong to which save would be lost otherwise.
  const pending = txPending || trPending;
  const err = Object.fromEntries(Object.entries(state.fieldErrors ?? {}).filter(([name]) => !retyped.has(name)));
  // What the last save has added, of either kind.
  const [added, setAdded] = useState("");

  const today = useToday(pageToday, timeZone, (before, now) => {
    // An entry that nobody has begun is one of the new day. One that is half typed, or was sent and not saved, or is being
    // edited, keeps its date, which the form shows as "Yesterday" from now on.
    const begun =
      pending ||
      (state !== initialFormState && !state.ok) ||
      ONE_ENTRY_FIELDS.some((name) => {
        const text = textInput(name)?.value ?? "";
        return changed.current.has(name) || (text !== "" && text !== initial[name]);
      });
    if (stored === undefined && !begun) setDate((d) => (d === before ? now : d));
  });

  // Bumped to remount the form with a draft.
  const [remount, setRemount] = useState(0);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const restored = sent ? draft : usableDraft();
    // A draft comes back once. One that this form was not opened for waits (see `asked`).
    if (draftKey && (restored || sent || !asked)) takeEntryDraft(draftKey);
    const form = formRef.current;
    if (hydrated || !form) return;
    // A page rendered by the server. Without a draft, what was chosen and typed in it before the scripts ran counts:
    // the browser keeps showing it, and React does not know.
    const next = restored?.kind ?? ((new FormData(form).get("kind") ?? kind) as EntryKind);
    const d = restored?.values ?? draftValues(form);
    setKind(next);
    if (d.walletId) setWalletId(d.walletId);
    setCategoryId(categories.some((c) => String(c.id) === d.categoryId && c.kind === next) ? d.categoryId! : "");
    if (next === "transfer" && d.walletId) transferFrom(d.walletId);
    else if (next !== "transfer" && d.fromWalletId) setWalletId(d.fromWalletId);
    if (d.fromWalletId) setFromWalletId(d.fromWalletId);
    if (d.toWalletId) setChosenTo(d.toWalletId);
    if (d.date) setDate(d.date);
    if (d.frequency) setFrequency(d.frequency as Frequency | "never");
    if (d.interval !== undefined) setEvery(d.interval);
    if (d.endDate !== undefined) setEndDate(d.endDate);
    setTexts((t) => ({ ...t, ...d }));
    if (restored) setRemount(1);
    // Once, on mount: later prop changes must not re-read storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function textInput(name: (typeof ONE_ENTRY_FIELDS)[number]) {
    const input = formRef.current?.elements.namedItem(name);
    return input instanceof HTMLInputElement ? input : null;
  }

  // A refreshed page can bring other values of the entry that is being edited: a save of this row was still on its way when
  // the row was opened again, or another tab has changed it. What nobody has changed here goes along. Otherwise the next
  // save, of the note say, would put the old amount back.
  useLayoutEffect(() => {
    const form = formRef.current;
    if (!form || stored === undefined || storedNow === undefined || storedNow === stored) return;
    const before = JSON.parse(stored) as EntryInitialValues;
    const now = new FormData(form);
    // After a save everything is as it was sent, and stored, but for what has been changed since.
    const untouched = (name: keyof EntryInitialValues) =>
      !changed.current.has(name) && (result.ok || (now.get(name) ?? "") === String(before[name] ?? ""));
    /** The pills keep their choice themselves. Each one is set: React takes no notice of one the browser has unticked. */
    const tick = (name: "walletId" | "categoryId") => {
      for (const pill of form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) {
        pill.checked = pill.value === String(initial[name]);
      }
    };
    if (initial.kind === "transfer") {
      if (untouched("fromWalletId")) setFromWalletId(String(initial.fromWalletId));
      if (untouched("toWalletId")) setChosenTo(String(initial.toWalletId));
    } else {
      // The categories are those of the kind: both or neither.
      if (untouched("kind") && untouched("categoryId")) {
        setKind(initial.kind);
        setCategoryId(String(initial.categoryId ?? ""));
        tick("categoryId");
      }
      if (untouched("walletId")) {
        setWalletId(String(initial.walletId));
        tick("walletId");
      }
    }
    if (untouched("date")) setDate(initial.date);
    for (const name of ONE_ENTRY_FIELDS) {
      const input = textInput(name);
      if (input && untouched(name)) input.value = initial[name] ?? "";
    }
    // Also what a field starts with that is not on screen now (the received amount). The tags field takes its own from here.
    setTexts((t) => {
      const next = { ...t };
      for (const name of [...ONE_ENTRY_FIELDS, "tags"] as const) if (t[name] === before[name]) next[name] = initial[name];
      return next;
    });
    setStored(storedNow);
    // When the stored entry changes, with the form as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedNow]);

  function saveDraft() {
    if (!draftKey) return;
    saveEntryDraft(draftKey, kind, formRef.current, Date.now(), stored, asked);
    draftOfSave.current = pending;
  }

  // Each action result is handled once, when it arrives (the other kind may be shown by then). A layout effect: in the
  // commit that brings the result, so that no key press comes in between (an Enter held down would save the same entry
  // again).
  const handled = useRef(new WeakSet<FormState>([initialFormState]));
  useLayoutEffect(() => {
    const arrived = [txState, trState].find((s) => !handled.current.has(s));
    if (!arrived) return;
    handled.current.add(arrived);
    const form = formRef.current;
    const focused = document.activeElement;
    // Nowhere in particular: on the page, or on the dialog around the form.
    const nowhere = !focused || focused.contains(form);
    if (!arrived.ok) {
      if (arrived.message === OUTDATED_MESSAGE) saveDraft();
      setAdded("");
      setRetyped(new Set(changed.current));
      // Refused: everything stays as it is, and focus moves to the first invalid control, unless the user has gone on
      // meanwhile, in the form or outside it.
      const goneOn = changed.current.size > 0 || arrived !== result || (!nowhere && focused !== focusAtSubmit.current);
      if (goneOn) setOvertaken((list) => (list.includes(arrived) ? list : [...list, arrived]));
      else shown(arrived);
      if (goneOn && !nowhere) return;
      const invalid = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
      const target =
        invalid?.getAttribute("role") === "radiogroup"
          ? (invalid.querySelector<HTMLElement>("input:checked") ?? invalid.querySelector<HTMLElement>("input"))
          : invalid;
      // The last one: refusals of earlier entries stand above it.
      const alert = [...(form?.querySelectorAll<HTMLElement>('[role="alert"]') ?? [])].at(-1);
      if (target) {
        target.focus();
      } else if (alert) {
        // Only a message: it may be far above the button that was pressed, and that button lost the focus while it was
        // disabled.
        alert.scrollIntoView({ block: "nearest" });
        if (document.activeElement === document.body) {
          alert.tabIndex = -1;
          alert.focus();
        }
      }
      return;
    }
    if (isInline) return; // `onSaved` has closed the row, or left it to what has been typed since
    // Saved: the next entry starts without the amount and the note (and never from `initial`, the copied entry). The
    // person may have begun it while the save ran: what was typed since the submit stays. So do the tags (a run of
    // holiday expenses shares them), also while a transfer is entered in between.
    for (const name of ONE_ENTRY_FIELDS) {
      const input = textInput(name);
      if (input && !changed.current.has(name)) input.value = "";
    }
    setTexts((t) => ({ tags: t.tags }));
    setAdded(arrived.message ?? "");
    if (!keepOpen) {
      // Refresh once the page behind is back, so it shows the new entry (back() is asynchronous).
      window.addEventListener("popstate", () => router.refresh(), { once: true });
      closeDialog();
      return;
    }
    // Without Repeat, so a second save cannot make a second rule by accident.
    if (!changed.current.has("frequency")) {
      setFrequency("never");
      setEvery("1");
      setEndDate("");
    }
    // Back to the amount, unless the user has gone on to another control of the form meanwhile.
    if (!form?.contains(focused)) textInput("amount")?.focus();
    // When a result arrives, with the form as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txState, trState]);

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

  function chooseDate(next: string) {
    // Neither the pills nor the calendar fire an input event.
    changed.current.add("date");
    setDate(next);
  }

  /** The first active wallet that is not `id`, for the other side of a transfer. */
  function otherWallet(id: string) {
    return String(activeWallets.find((w) => String(w.id) !== id)?.id ?? "");
  }

  /** The wallet of an expense / income becomes the source of a transfer. */
  function transferFrom(id: string) {
    setFromWalletId(id);
    if (chosenTo === id) setChosenTo(otherWallet(id));
  }

  /** Nothing more is said of `refusal`, here or once the form is gone. */
  function isOver(refusal: FormState) {
    shown(refusal);
    setOvertaken((list) => list.filter((r) => r !== refusal));
    setOver((list) => [...list, refusal]);
  }

  function changeKind(next: EntryKind) {
    if (next === kind) return;
    setKind(next);
    // The amount (and tags) input belongs to the kind's branch of the form, so switching between Transfer and
    // Expense / Income mounts a new one: carry what is typed over as its default.
    const typed = formRef.current ? draftValues(formRef.current) : {};
    setTexts((t) => ({ ...t, amount: typed.amount ?? t.amount, note: typed.note ?? t.note, tags: typed.tags ?? t.tags }));
    // Categories belong to one kind; keep the choice only if it still fits.
    if (!allCategories.some((c) => String(c.id) === categoryId && c.kind === next)) setCategoryId("");
    // Carry the chosen wallet over as the transfer source and back.
    if (next === "transfer" && walletId) transferFrom(walletId);
    else if (kind === "transfer" && fromWalletId) setWalletId(fromWalletId);
  }

  const form = (
    <form
      id={formId}
      ref={formRef}
      key={remount}
      action={isTransfer ? trFormAction : txFormAction}
      onInput={(e) => changed.current.add((e.target as HTMLInputElement).name)}
      onSubmit={() => {
        changed.current.clear();
        setRetyped(new Set());
        // Nothing in the fields is about these any more (the ones listed at the top stay there).
        setOver((list) => [...list, ...overtaken, isTransfer ? txState : trState]);
        if (keepOpen) {
          // What is typed from here on is the next entry, and its amount replaces the one being saved.
          textInput("amount")?.focus();
          textInput("amount")?.select();
        } else {
          // The same entry once more: what was said of the last try is over.
          overtaken.forEach(isOver);
        }
        focusAtSubmit.current = document.activeElement;
      }}
      // React resets a form once its action has run. This one keeps what is in it: a refused save is corrected, not
      // typed again, and after a save the effect above clears what belonged to that entry.
      onReset={(e) => e.preventDefault()}
      className={isInline ? "space-y-4" : "space-y-6"}
      noValidate
    >
      <input type="hidden" name="returnTo" value={returnTo} />
      {isDialog && <input type="hidden" name="mode" value="dialog" />}
      {/* In view wherever the form is scrolled to: the user is at the next entry, not up here. In the dialog flush with
          its header (the negative `top` cancels the body's padding). */}
      {overtaken.length > 0 && (
        <div
          className={cn(
            "sticky z-10 max-h-[40dvh] space-y-2 overflow-y-auto",
            isDialog ? "-top-2" : "top-2",
            isInline ? "bg-surface-open" : "bg-surface",
          )}
        >
          {overtaken.map((refusal, i) => (
            <Notice
              key={i}
              message={refusedEntry(refusal)}
              onDismiss={(byKeyboard) => {
                // The button goes, and the focus on it would be lost.
                if (byKeyboard && overtaken.length === 1) textInput("amount")?.focus();
                isOver(refusal);
              }}
            />
          ))}
        </div>
      )}
      {!state.ok && !overtaken.includes(state) && <FormError message={state.message} />}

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
          <Link href="/wallets/new" replace={isDialog} className="mt-2 inline-block font-medium text-accent-hover hover:underline">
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
                onChange={(e) => setChosenTo(e.target.value)}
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
                defaultValue={texts.amount}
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
                  defaultValue={texts.receivedAmount}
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
            defaultValue={texts.amount}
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
                onOutdated={saveDraft}
                onCreated={(c) => {
                  justCreated.current = c.id;
                  setCreated((list) => [...list, c]);
                  // `categoryId` is the choice at the time of "Add": one made since stands.
                  setCategoryId((now) => (now === categoryId ? String(c.id) : now));
                }}
              />
              {/* Leaves the form: what was typed is kept as a draft and comes back when this form opens again. It takes
                  the dialog's place in the history: a dialog that Back has brought back no longer knows the page behind
                  it (Next.js), and a save in it would end on an empty full page. */}
              <Link
                href="/categories"
                replace={isDialog}
                onNavigate={saveDraft}
                className={cn(dashedPill, focusRing)}
              >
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
                  onClick={() => chooseDate(d.value)}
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
                onChange={chooseDate}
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
              defaultValue={texts.note}
              error={err.note}
            />
            <FieldError id={pid("note")}>{err.note}</FieldError>
          </div>

          {!isTransfer && (
            <TagsField id={pid("tags")} defaultValue={texts.tags ?? ""} options={tags} error={err.tags} />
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
    // Like the dialog's, the footer sits outside the <form>: it holds the Delete form (forms cannot nest).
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

  // The dialog's footer sits outside the <form>; its submit button joins it through `form=`.
  return (
    <div className="space-y-5">
      {form}
      {/* From `sm` the footer stays at the bottom of the dialog's scrolling body, so Add is in view however long the
          form is. The negative margins and the negative `bottom` cancel that body's padding (a sticky box is held
          inside the padding, not at the edge). On a phone the footer is three stacked rows, too tall to pin over a
          sheet. */}
      <div className="space-y-3 border-t border-border pt-4 sm:sticky sm:-bottom-7 sm:z-10 sm:-mx-7 sm:-mb-7 sm:bg-surface sm:px-7 sm:pb-7">
        {/* Empty while the next save runs: the same words twice in a row are no news to a screen reader. */}
        <p role="status" className={cn("text-sm font-medium text-income", added ? "min-h-5" : "sr-only")}>
          {pending ? "" : added}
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
  // Left empty it is saved as every 1.
  const n = every.trim() === "" ? 1 : /^\d{1,2}$/.test(every.trim()) && Number(every) >= 1 ? Number(every) : null;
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
