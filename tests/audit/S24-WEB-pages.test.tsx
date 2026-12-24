// Sweep 2026-12-24, area WEB: /transactions and its own URL. The page is rendered whole (its async function awaited, then
// to HTML), with Next's request APIs mocked and the services running for real.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: 0 }));

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: session.userId, timeZone: "UTC" }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {} }),
  usePathname: () => "/transactions",
  useSearchParams: () => new URLSearchParams(),
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

import { createTransaction } from "@/server/transactions";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const { default: TransactionsPage } = await import("@/app/(app)/transactions/page");

/** The page's text, or the URL it redirects to. */
async function load(url: string): Promise<{ text: string } | { redirect: string }> {
  const query = Object.fromEntries(new URL(url, "http://app.test").searchParams);
  try {
    const html = renderToStaticMarkup(await TransactionsPage({ searchParams: Promise.resolve(query) }));
    return { text: html.replace(/<noscript>[\s\S]*?<\/noscript>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ") };
  } catch (err) {
    if (err instanceof RedirectSignal) return { redirect: err.url };
    throw err;
  }
}

beforeEach(async () => {
  const user = await makeUser(await useFreshDb(), "alice@example.com");
  session.userId = user.id;
  const cash = await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
  await createTransaction(user.id, { walletId: cash.id, kind: "expense", categoryId: user.cat("Food"), amountMinor: 1000, date: "2026-12-15" });
});

describe("S24-WEB: /transactions", () => {
  it("WEB-10: ?done=%20 settles on a page instead of redirecting to itself for ever", async () => {
    const first = await load("/transactions?done=%20");
    expect(first).toEqual({ redirect: "/transactions" });
    // A bulk edit's result still rides along when another parameter is empty.
    expect(await load("/transactions?q=&done=c.4.42.0.0.3")).toEqual({ redirect: "/transactions?done=c.4.42.0.0.3" });
  });

  it("WEB-11: an unknown wallet with one day selected lists nothing, and the day strip counts nothing either", async () => {
    const day = "from=2026-12-15&to=2026-12-15";
    expect(await load(`/transactions?${day}`)).toMatchObject({ text: expect.stringContaining("€10.00 on 15 December") });
    const unknown = await load(`/transactions?wallet=999999&${day}`);
    expect(unknown).toMatchObject({ text: expect.stringContaining("0 match your filters") });
    expect(unknown).not.toMatchObject({ text: expect.stringContaining("€10.00") });
  });
});
