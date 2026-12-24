import "server-only";
import type { CategoryOption, EntryInitialValues, EntryKind, WalletOption } from "@/components/transactions/entry-form";
import type { TagOption } from "@/components/transactions/tags-field";
import { parseIdText } from "@/lib/ids";
import { minorToInputValue } from "@/lib/money";
import { DEFAULT_RETURN_TO, safeReturnTo } from "@/lib/return-to";
import { joinTags } from "@/lib/tags";
import { listCategories, type CategoryView } from "@/server/categories";
import { listTags, type TagView } from "@/server/tags";
import { listWalletGroups } from "@/server/wallet-groups";
import { getTransaction } from "@/server/transactions";
import { getTransfer } from "@/server/transfers";
import { getWallet, listWallets, type WalletView } from "@/server/wallets";

const toOption = (w: WalletView, grouped: boolean): WalletOption => ({
  id: w.id,
  name: w.name,
  currency: w.currency,
  // A wallet of an archived group counts as archived (it is only offered when an entry already uses it).
  archived: w.archivedAt !== null || w.groupArchived,
  ...(grouped ? { groupName: w.groupName } : {}),
});

/**
 * Picker options for `wallets`. With `grouped` (the user has two or more unarchived groups) they carry `groupName`
 * and come ordered by group position (then as given), so the pickers can show one <optgroup> per group.
 */
export function toWalletOptions(wallets: WalletView[], grouped: boolean): WalletOption[] {
  const list = [...wallets];
  if (grouped) {
    list.sort((a, b) => a.groupPosition - b.groupPosition || a.groupId - b.groupId);
  }
  return list.map((w) => toOption(w, grouped));
}

/**
 * Active wallets, plus the given (possibly archived) wallets an existing entry already uses. Never narrowed by the
 * selected group (a transfer can cross groups); see `toWalletOptions` for the grouping.
 */
export async function walletOptions(userId: number, keepWalletIds: number[] = []): Promise<WalletOption[]> {
  const active = await listWallets(userId);
  const extra = (
    await Promise.all(
      keepWalletIds
        .filter((id, i, all) => all.indexOf(id) === i && !active.some((w) => w.id === id))
        .map((id) => getWallet(userId, id)),
    )
  ).filter((w): w is WalletView => w !== null);
  const openGroups = (await listWalletGroups(userId)).filter((g) => g.archivedAt === null);
  return toWalletOptions([...active, ...extra], openGroups.length >= 2);
}

/**
 * The /transactions `?wallet=` filter as a wallet of the user's: looked up among `groupWallets` (the selected group's)
 * first, then among all of the user's wallets, archived included, since an explicit wallet filter wins over the
 * selected group. Undefined for no filter or an id that is no wallet of theirs (the list then matches nothing).
 */
export async function resolveWalletFilter(
  userId: number,
  walletId: number | undefined,
  groupWallets: WalletView[],
): Promise<WalletView | undefined> {
  if (walletId === undefined) return undefined;
  return groupWallets.find((w) => w.id === walletId) ?? (await getWallet(userId, walletId)) ?? undefined;
}

/**
 * Picker options for `categories`: an archived one is flagged and labelled "Name (archived)", so a list that keeps it
 * (history filters, an entry that already uses it) shows why it is there.
 */
export function toCategoryOptions(categories: CategoryView[]): CategoryOption[] {
  return categories.map(({ id, name, kind, archivedAt, color }) => {
    const option: CategoryOption = archivedAt ? { id, name: `${name} (archived)`, kind, archived: true } : { id, name, kind };
    return color ? { ...option, color } : option;
  });
}

/**
 * Active categories, plus the given (possibly archived) categories an existing entry already uses, like
 * `walletOptions`: an archived category is hidden from the pickers but stays selected on the entry that has it.
 */
export async function categoryOptions(userId: number, keepCategoryIds: (number | null)[] = []): Promise<CategoryOption[]> {
  const keep = new Set(keepCategoryIds.filter((id): id is number => id !== null));
  const all = await listCategories(userId, undefined, { includeArchived: keep.size > 0 });
  return toCategoryOptions(all.filter((c) => !c.archivedAt || keep.has(c.id)));
}

/** The entry form's Tags suggestions: every tag of the user with its use count. */
export function toTagOptions(list: TagView[]): TagOption[] {
  return list.map((t) => ({ name: t.name, count: t.transactionCount }));
}

export async function tagOptions(userId: number): Promise<TagOption[]> {
  return toTagOptions(await listTags(userId));
}

/** First value of a search param. */
export function param(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Positive integer id from a route/search param, else null. */
export function parseId(value: string | string[] | undefined): number | null {
  return parseIdText(param(value));
}

const ALL_KINDS: readonly EntryKind[] = ["expense", "income", "transfer"];

/**
 * The entry form's kind switch without JavaScript (`EntryForm` `kindHrefs`): for each kind, `path` with the page's
 * query and `kind=<that kind>`. The other parameters stay (`wallet`, `repeat`, …), `returnTo` only through
 * `safeReturnTo` (and left out when it is the default), and `from` (Duplicate) is dropped: it would win over the kind.
 */
export function kindSwitchHrefs(
  path: string,
  searchParams: Record<string, string | string[] | undefined>,
  kinds: readonly EntryKind[] = ALL_KINDS,
): Partial<Record<EntryKind, string>> {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (key === "kind" || key === "from" || key === "returnTo" || value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) kept.append(key, v);
  }
  const returnTo = safeReturnTo(searchParams.returnTo);
  const out: Partial<Record<EntryKind, string>> = {};
  for (const kind of kinds) {
    const query = new URLSearchParams(kept);
    query.set("kind", kind);
    if (returnTo !== DEFAULT_RETURN_TO) query.set("returnTo", returnTo);
    out[kind] = `${path}?${query}`;
  }
  return out;
}

type Initial = EntryInitialValues;

/**
 * `?from=<id>` ("Duplicate" in an open row): the Add form's starting values copied from that entry of the user's —
 * kind, wallet, category, amount, note and tags, or for a transfer leg its transfer's wallets and amounts — dated
 * `today`. A wallet or category the form does not offer (archived) is left unselected; the form then takes its first
 * wallet, and an amount is only copied when that one has the same currency (¥1,200 is not €1,200). The repeating rule
 * is never copied. Null for a missing or another user's id (the empty form shows).
 */
export async function duplicateInitial(
  userId: number,
  fromId: number | null,
  today: string,
  offered: { wallets: WalletOption[]; categories: CategoryOption[] },
): Promise<Initial | null> {
  if (fromId === null) return null;
  const t = await getTransaction(userId, fromId);
  if (!t) return null;
  const active = offered.wallets.filter((w) => !w.archived);
  const walletOk = (id: number) => active.some((w) => w.id === id);
  /** The amount as typed, when the wallet the form shows for it is in its currency. */
  const amountIn = (wallet: WalletOption | undefined, amountMinor: number, currency: string) =>
    wallet?.currency === currency ? minorToInputValue(amountMinor, currency) : undefined;
  if (t.transferId !== null) {
    const tr = await getTransfer(userId, t.transferId);
    if (!tr) return null;
    // As the form chooses them (`EntryForm`): the first wallet that is not on the other side.
    const from = active.find((w) => w.id === tr.from.walletId) ?? active.find((w) => w.id !== tr.to.walletId);
    const to = active.find((w) => w.id === tr.to.walletId) ?? active.find((w) => w.id !== from?.id);
    return {
      kind: "transfer",
      fromWalletId: walletOk(tr.from.walletId) ? tr.from.walletId : undefined,
      toWalletId: walletOk(tr.to.walletId) ? tr.to.walletId : undefined,
      amount: amountIn(from, tr.from.amountMinor, tr.from.currency),
      receivedAmount:
        tr.from.currency !== tr.to.currency ? amountIn(to, tr.to.amountMinor, tr.to.currency) : undefined,
      date: today,
      note: tr.note ?? "",
    };
  }
  const kind = t.kind === "income" ? "income" : "expense";
  const categoryOk = offered.categories.some((c) => c.id === t.categoryId && c.kind === kind && !c.archived);
  return {
    kind,
    walletId: walletOk(t.walletId) ? t.walletId : undefined,
    categoryId: categoryOk ? (t.categoryId ?? undefined) : undefined,
    amount: amountIn(active.find((w) => w.id === t.walletId) ?? active[0], t.amountMinor, t.currency),
    date: today,
    note: t.note ?? "",
    tags: joinTags(t.tags),
  };
}
