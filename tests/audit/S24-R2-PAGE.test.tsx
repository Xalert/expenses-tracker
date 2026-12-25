// Sweep 2026-12-24, round 2, area PAGE: findings that show in a page rendered to HTML. The ones that need a browser are in
// e2e/ (`R2-PAGE-…`), the one about cookies in S24-R2-PAGE-group-cookie.test.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTransaction } from "@/server/transactions";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const session = vi.hoisted(() => ({ userId: 0 }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: session.userId, displayName: "Ana", username: "ana", timeZone: "UTC" }),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => ({ get: () => null }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

const { default: OverviewPage } = await import("@/app/(app)/page");
const { default: WalletsPage } = await import("@/app/(app)/wallets/page");

type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<React.ReactNode>;
const textOf = async (page: unknown) =>
  renderToStaticMarkup(await (page as Page)({ searchParams: Promise.resolve({}) }))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  vi.stubEnv("EXCHANGE_RATES", "false");
  user = await makeUser(await useFreshDb(), "ana@example.com");
  session.userId = user.id;
});

describe("S24-R2-PAGE", () => {
  it("R2-PAGE-6: with every wallet in an archived group the Overview does not send to a wallet to unarchive", async () => {
    const trips = await createWalletGroup(user.id, { name: "Trips" });
    const card = await createWallet(user.id, { name: "Card", currency: "EUR", initialBalanceMinor: 0, groupId: trips.id });
    await createTransaction(user.id, { walletId: card.id, kind: "expense", categoryId: user.cat("Food"), amountMinor: 500, date: "2026-12-01", note: null });
    await archiveWalletGroup(user.id, trips.id);
    // The Wallets page says what is so since round 1.
    expect(await textOf(WalletsPage)).toContain("Your wallets are all in archived groups. Unarchive a group below");
    expect(await textOf(OverviewPage)).not.toContain("All your wallets are archived. Create a new one or unarchive one from the Wallets page.");
  });
});

it("PAGE-25: no figure on the wallet cards has two font weights (\"No change this month\" was as heavy as a change)", async () => {
  await createWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 0 });
  const html = renderToStaticMarkup(await (WalletsPage as Page)({ searchParams: Promise.resolve({}) }));
  expect(html).toMatch(/<span class="[^"]*text-muted-foreground"[^>]*>No change this month</);
  const weights = (classes: string) => classes.match(/(?<![\w:-])font-(normal|medium|semibold|bold|extrabold)(?![\w!-])/g) ?? [];
  const twice = [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1]!).filter((classes) => weights(classes).length > 1);
  expect(twice).toEqual([]);
});
