// Findings of the 2026-12-24 sweep, area PAGE, that show without a browser: whole pages rendered to HTML and the
// actions behind them. The others (client state, focus, two tabs, widths) are in e2e/, named by their IDs too.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTransaction, listTransactions } from "@/server/transactions";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { archiveWallet, createWallet, deleteWallet, unarchiveWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const session = vi.hoisted(() => ({ userId: 0 }));
const jar = vi.hoisted(() => ({ values: new Map<string, string>() }));

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: session.userId, displayName: "Ana", username: "ana", timeZone: "UTC" }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.values.has(name) ? { name, value: jar.values.get(name)! } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));

const { default: OverviewPage } = await import("@/app/(app)/page");
const { default: TransactionsPage } = await import("@/app/(app)/transactions/page");
const { default: WalletsPage } = await import("@/app/(app)/wallets/page");
const { bulkEditAction } = await import("@/app/(app)/transactions/bulk-actions");

type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<React.ReactNode>;
const render = async (page: unknown, sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await (page as Page)({ searchParams: Promise.resolve(sp) }));
/** The page's text, tags out, entities and spaces normalised. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const selectGroup = (id: number | null) => (id === null ? jar.values.delete("et_wallet_group") : jar.values.set("et_wallet_group", String(id)));

let user: Awaited<ReturnType<typeof makeUser>>;
const today = () => new Date().toISOString().slice(0, 10);

const wallet = (name: string, currency: string, groupId?: number) =>
  createWallet(user.id, { name, currency, initialBalanceMinor: 0, groupId });
const spend = (walletId: number, category: string, date: string, extra: { note?: string; tags?: string[] } = {}) =>
  createTransaction(user.id, { walletId, kind: "expense", categoryId: user.cat(category), amountMinor: 500, date, note: null, ...extra });

beforeEach(async () => {
  vi.stubEnv("EXCHANGE_RATES", "false");
  const db = await useFreshDb();
  user = await makeUser(db, "ana@example.com");
  session.userId = user.id;
  jar.values.clear();
});

describe("S24 PAGE findings", () => {
  it("PAGE-4: “all matching” changes the entries of the list on screen, also when another tab has changed the group since", async () => {
    const business = await createWalletGroup(user.id, { name: "Business" });
    const personal = await wallet("Main", "EUR");
    const till = await wallet("Till", "EUR", business.id);
    for (let i = 0; i < 55; i++) await spend(till.id, "Bills", today());
    for (let i = 0; i < 5; i++) await spend(personal.id, "Bills", today());

    selectGroup(business.id);
    const html = await render(TransactionsPage, { select: "1" });
    expect(textOf(html)).toContain("Select all 55 matching entries");
    // What the form posts: its hidden fields as rendered, plus the user's choices.
    const posted = (changed: Record<string, string> = {}) => {
      const form = new FormData();
      const bar = /id="bulk-edit"[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
      for (const [input] of bar.matchAll(/<input type="hidden"[^>]*>/g)) {
        const name = /name="([^"]*)"/.exec(input)?.[1];
        if (name) form.append(name, (/value="([^"]*)"/.exec(input)?.[1] ?? "").replace(/&amp;/g, "&"));
      }
      const choices = { scope: "all", op: "category", categoryId: String(user.cat("Groceries")), ...changed };
      for (const [name, value] of Object.entries(choices)) form.set(name, value);
      return form;
    };
    const moved = async () => {
      const count = async (walletId: number) =>
        (await listTransactions(user.id, { walletId, categoryIds: [user.cat("Groceries")], limit: 1 })).total;
      return { business: await count(till.id), personal: await count(personal.id) };
    };

    selectGroup(null); // another tab: All groups
    // A group or month that cannot be read changes nothing, rather than everything.
    for (const [name, value] of [["group", "x"], ["group", "0"], ["thisMonth", "2026-13"], ["thisMonth", ""]]) {
      expect(await bulkEditAction({}, posted({ [name]: value })), `${name}=${value}`).toMatchObject({
        message: "This list can't be read any more. Reload the page and select again.",
      });
    }
    expect(await moved()).toEqual({ business: 0, personal: 0 });
    await expect(bulkEditAction({}, posted())).rejects.toThrow("redirect");
    expect(await moved()).toEqual({ business: 55, personal: 0 });
  });

  it("PAGE-8: the list of a wallet from another group is not “No transactions yet” in a month without entries", async () => {
    const business = await createWalletGroup(user.id, { name: "Business" }); // selected, and empty
    const main = await wallet("Main", "EUR");
    await spend(main.id, "Food", "2026-03-05");
    selectGroup(business.id);
    // The wallet page's "Open in Transactions" for a month without entries.
    const text = textOf(await render(TransactionsPage, { wallet: String(main.id), month: "2026-05" }));
    expect(text).not.toContain("No transactions yet");
    expect(text).toContain("Wallet: Main"); // the chip row, with its month stepper
  });

  it("PAGE-12: “All your wallets are archived” and “Create your first wallet” show only when they are true", async () => {
    const trips = await createWalletGroup(user.id, { name: "Trips" });
    const main = await wallet("Main", "EUR");
    const old = await wallet("Old", "EUR", trips.id);
    // Every wallet archived and nothing logged yet: this is not the account's first wallet.
    await archiveWallet(user.id, old.id);
    await archiveWallet(user.id, main.id);
    expect.soft(textOf(await render(OverviewPage))).not.toContain("Create your first wallet");
    // A group whose only wallet is archived, while "Main" is active in another group.
    await unarchiveWallet(user.id, main.id);
    await unarchiveWallet(user.id, old.id);
    await spend(old.id, "Food", today());
    await archiveWallet(user.id, old.id);
    selectGroup(trips.id);
    expect.soft(textOf(await render(WalletsPage))).not.toContain("All your wallets are archived");
    expect.soft(textOf(await render(OverviewPage))).not.toContain("All your wallets are archived");
    // Only wallets of an archived group: no wallet is listed "below" to unarchive.
    selectGroup(null);
    await unarchiveWallet(user.id, old.id);
    await archiveWalletGroup(user.id, trips.id);
    await deleteWallet(user.id, main.id);
    expect.soft(textOf(await render(WalletsPage))).not.toContain("Unarchive one below");
  });

  it("PAGE-17: the wallet filters name a wallet of an archived group as archived", async () => {
    const trips = await createWalletGroup(user.id, { name: "Trips" });
    const travel = await wallet("Travel card", "EUR", trips.id);
    await wallet("Main", "EUR");
    await spend(travel.id, "Food", today());
    await archiveWalletGroup(user.id, trips.id);
    const text = textOf(await render(TransactionsPage, { wallet: String(travel.id) }));
    expect(text).toContain("Travel card · EUR (archived)");
    expect(text).not.toContain("Main · EUR (archived)");
  });
});
