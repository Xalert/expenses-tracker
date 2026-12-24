// Audit proofs (sweep of 2026-12-24, round 2, area SRV): what is wrong with, or was missed next to, the fixes of amounts,
// rates and overlapping requests. Each `it` asserts the correct behaviour. The pages are the real ones, rendered to
// plain text; `fetch` is a stub standing in for the rate provider.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: 0, timeZone: "UTC" as string | null }));
vi.mock("@/lib/auth", () => {
  const user = async () => ({ id: session.userId, timeZone: session.timeZone, displayName: "Alice", username: "alice" });
  return { requireUser: user, getCurrentUser: user };
});
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {}, replace() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
/** What another request commits while this one waits for the account's lock (PGlite has one connection: no real wait). */
const meanwhile = vi.hoisted(() => ({ run: null as null | ((tx: unknown) => Promise<unknown>) }));
vi.mock("@/server/_lock", async (original) => {
  const real = await original<typeof import("@/server/_lock")>();
  return {
    lockAccount: async (tx: Parameters<typeof real.lockAccount>[0], userId: number) => {
      const run = meanwhile.run;
      meanwhile.run = null;
      await run?.(tx);
      await real.lockAccount(tx, userId);
    },
  };
});

import CategoriesPage from "@/app/(app)/categories/page";
import OverviewPage from "@/app/(app)/page";
import ReportsPage from "@/app/(app)/reports/page";
import { eq } from "drizzle-orm";
import { createDatabase, retryOverlaps, type DB } from "@/db";
import { walletGroups, wallets } from "@/db/schema";
import { addDays } from "@/lib/dates";
import { initials } from "@/lib/user-id";
import { resetExchangeRatesCache } from "@/server/exchange-rates";
import { previewImport } from "@/server/import";
import { createRecurringEntry, getRecurring, pauseRecurring, updateRecurring } from "@/server/recurring";
import { createTransaction } from "@/server/transactions";
import { createWalletGroup, deleteWalletGroup } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
let u: Awaited<ReturnType<typeof makeUser>>;

const page = async (Page: unknown, params: Record<string, string> = {}) =>
  renderToStaticMarkup(await (Page as (p: unknown) => Promise<ReactElement>)({ searchParams: Promise.resolve(params) }))
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/** A provider that answers every asked weekday up to today with `rates`. */
function provider(rates: (date: string) => Record<string, number> = () => ({ USD: 1.25 })) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const m = /\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?base=EUR$/.exec(url)!;
      const out: Record<string, Record<string, number>> = {};
      const today = new Date().toISOString().slice(0, 10);
      for (let d = m[1]; d <= m[2] && d <= today; d = addDays(d, 1)) {
        if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) out[d] = rates(d);
      }
      return new Response(JSON.stringify({ base: "EUR", rates: out }), { status: 200 });
    }),
  );
}
function offline() {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
}

const wallet = (currency: string) => createWallet(u.id, { name: `${currency} wallet`, currency, initialBalanceMinor: 0 });
const spend = (walletId: number, amountMinor: number, date: string, category = "Food") =>
  createTransaction(u.id, { walletId, kind: "expense", categoryId: u.cat(category), amountMinor, date });

beforeEach(async () => {
  db = await useFreshDb();
  u = await makeUser(db, "a@example.com");
  session.userId = u.id;
  resetExchangeRatesCache();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
  vi.stubEnv("EXCHANGE_RATES", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("an outage while older days are not stored yet (next to CALC-3 and CALC-4)", () => {
  it("R2-SRV-1: the page says that the provider could not be reached, not that USD has no exchange rate", async () => {
    provider();
    const eur = await wallet("EUR");
    const usd = await wallet("USD");
    await spend(eur.id, 1000, "2026-10-05");
    await spend(usd.id, 5000, "2026-10-06");
    await spend(usd.id, 5000, "2026-12-03");
    await page(OverviewPage, { currency: "EUR" }); // December: stores the days from 25 October on
    offline(); // or slower than the 4 s limit: the year asks for 22 months at once
    for (const [name, Page, params] of [
      ["Overview, October", OverviewPage, { month: "2026-10" }],
      ["Reports, October", ReportsPage, { month: "2026-10" }],
      ["Reports, 2026", ReportsPage, { year: "2026" }],
      ["Categories, October", CategoriesPage, { month: "2026-10" }],
    ] as const) {
      const shown = await page(Page, { currency: "EUR", ...params });
      expect.soft(shown, name).not.toMatch(/No exchange rate for USD/);
      expect.soft(shown, name).not.toContain("Enter a rate for USD");
      expect.soft(shown, name).toMatch(/could not be (updated|loaded)|not available now/);
    }
  });
});

describe("an outage while days between two stored months are missing (next to CALC-4)", () => {
  it("R2-SRV-1: the page says that January's rates stood in for June", async () => {
    // One EUR is 1.00 USD in January and 1.25 USD from February on.
    provider((d) => ({ USD: d < "2026-02-01" ? 1 : 1.25 }));
    await wallet("EUR");
    const usd = await wallet("USD");
    await spend(usd.id, 10_000, "2026-06-10"); // $100.00: €80.00 that day
    await page(OverviewPage, { month: "2026-01", currency: "EUR" });
    await page(OverviewPage, { currency: "EUR" });
    offline();
    const shown = await page(ReportsPage, { year: "2026", currency: "EUR" });
    // Without June's rates the page may show €100.00 (January's), but then it has to say so.
    if (!/€80\.00/.test(shown)) expect(shown).toMatch(/could not be (updated|loaded)|not available now/);
  });
});

describe("the statement importer's own currency decimals (next to CALC-1)", () => {
  /** The page's pure core as a browser runs it whose `Intl` has `digits` decimals for the currencies named. */
  const coreIn = (digits: Record<string, number>) => {
    const html = fs.readFileSync(path.resolve(import.meta.dirname, "../../tools/statement-importer/index.html"), "utf8");
    const context = vm.createContext({});
    vm.runInContext(
      `{ const Real = Intl.NumberFormat, digits = ${JSON.stringify(digits)};
         Intl.NumberFormat = function (l, o) {
           return o.currency in digits ? { resolvedOptions: () => ({ maximumFractionDigits: digits[o.currency] }) } : new Real(l, o);
         }; }`,
      context,
    );
    vm.runInContext(/<script id="importer-core">([\s\S]*?)<\/script>/.exec(html)![1], context);
    return (context as unknown as { ImporterCore: Record<string, (...a: unknown[]) => never> }).ImporterCore;
  };
  const statement = (core: ReturnType<typeof coreIn>, currency: string, amount: string) =>
    core.settleStatement(
      { currency },
      [{ date: "2026-12-01", description: "Shop", merchant: "Shop", direction: "out", amount, currency, balance: null, original_amount: null, original_currency: null }],
    ) as unknown as { rows: { minor: number }[]; dropped: { reason?: string }[] };

  it("R2-SRV-2: a dinar amount with paras is read in Chrome, and a forint file made in Firefox or Safari can be imported", async () => {
    // What each browser's Intl answers (measured in round 1: Chrome RSD 0; Firefox and WebKit HUF 2). The app: RSD 2, HUF 0.
    const chrome = coreIn({ RSD: 0, HUF: 0 });
    const read = statement(chrome, "RSD", "1234.56");
    expect.soft(read.dropped).toEqual([]);
    expect.soft(read.rows.map((r) => r.minor)).toEqual([123456]);

    const firefox = coreIn({ RSD: 2, HUF: 2 });
    const [row] = statement(firefox, "HUF", "1500").rows;
    const csv = firefox.toCsv(
      firefox.exportRecords([
        { date: "2026-12-01", kind: "expense", direction: "out", wallet: { name: "OTP", currency: "HUF" }, minor: row.minor, category: "Food", note: "", other: null, otherMinor: null },
      ]) as never,
    ) as unknown as string;
    const preview = await previewImport(u.id, csv);
    expect.soft(preview.problems).toEqual([]);
    expect.soft(preview.transactionsToAdd).toBe(1);
  });
});

describe("a currency whose rates end inside the period (next to CALC-3)", () => {
  it("R2-SRV-3: the page does not call a currency left out whose entries it has counted", async () => {
    // The European Central Bank last quoted the rouble on 1 March 2022.
    provider((d): Record<string, number> => (d <= "2022-03-01" ? { RUB: 100 } : { USD: 1.25 }));
    const eur = await wallet("EUR");
    const rub = await wallet("RUB");
    await spend(eur.id, 1000, "2022-01-10");
    await spend(rub.id, 500_000, "2022-01-11"); // €50.00, in the total
    await spend(rub.id, 700_000, "2022-06-01"); // no rate that day: left out
    const shown = await page(ReportsPage, { year: "2022", currency: "EUR" });
    expect(shown).toMatch(/€60\.00/); // the January roubles are counted
    expect(shown).not.toMatch(/No exchange rate for RUB\. Not included: wallets in RUB\./);
  });
});

describe("the next date a form shows, left alone (next to CALC-13)", () => {
  it("R2-SRV-4: a paused rule's rhythm can be changed without touching its next date", async () => {
    const cash = await wallet("EUR");
    const entry = { walletId: cash.id, kind: "expense" as const, categoryId: u.cat("Food"), amountMinor: 1000 };
    const { rule } = await createRecurringEntry(u.id, { ...entry, date: "2026-10-05" }, { frequency: "monthly" }, "2026-10-05");
    await pauseRecurring(u.id, rule.id);
    // Seven weeks later the edit form shows 5 November; only "Monthly" becomes "Weekly".
    const shown = (await getRecurring(u.id, rule.id))!.nextDate!;
    expect(shown).toBe("2026-11-05");
    const saved = await updateRecurring(
      u.id,
      rule.id,
      { walletId: cash.id, categoryId: u.cat("Food"), amountMinor: 1000, frequency: "weekly", interval: 1, nextDate: shown, shownNextDate: shown },
      "2026-12-24",
    );
    expect([saved.status, saved.frequency, saved.nextDate]).toEqual(["paused", "weekly", "2026-12-31"]); // Thursdays
  });
});

describe("the loser of a race (next to RACE-3 and RACE-5)", () => {
  // The others need two connections: R2-SRV-5, R2-SRV-9, the tags of R2-SRV-7 and RACE-6 are in e2e/overlapping.spec.ts.
  it("R2-SRV-6: a wallet group deleted twice at once: the second request is told that it is gone", async () => {
    const side = await createWalletGroup(u.id, { name: "Side" });
    meanwhile.run = (tx) => (tx as DB).delete(walletGroups).where(eq(walletGroups.id, side.id));
    await expect(deleteWalletGroup(u.id, side.id)).rejects.toThrow("Group not found.");
  });
});

describe("a transaction that lost to an overlapping one, on PostgreSQL 18 and later (next to RACE-3)", () => {
  it("R2-SRV-7: a row that has just been put to use is refused with 23001 there, and runs again too", async () => {
    // PGlite 0.6 is PostgreSQL 19. Account deletion meets this: an entry saved between its deletes keeps the wallet.
    const cash = await wallet("EUR");
    await spend(cash.id, 100, "2026-12-01");
    let runs = 0;
    const again = retryOverlaps({ transaction: db.transaction.bind(db) } as DB).transaction(async (tx) => {
      if (++runs === 1) await tx.delete(wallets).where(eq(wallets.id, cash.id));
      return "the second run";
    });
    await expect(again).resolves.toBe("the second run");
  });
});

describe("a database that cannot be reached (next to HOST-9)", () => {
  it("R2-SRV-10: the message says why, also for a host with several addresses", async () => {
    // localhost is ::1 and 127.0.0.1: Node tries both and fails with one error for the two, without a message of its own.
    const opened = createDatabase("postgres://expenses:expenses@localhost:1/none");
    await expect(opened).rejects.toThrow(/^Could not connect to the database: .*ECONNREFUSED/);
  });
});

describe("the account button (next to CALC-14)", () => {
  it("R2-SRV-8: the initials are the same in a Turkish browser as on the server", () => {
    const onTheServer = initials("ion.pop");
    // What Chromium, Firefox and WebKit do with the locale tr-TR: "i" becomes "\u0130". Node ignores its locale here.
    const real = String.prototype.toLocaleUpperCase;
    vi.spyOn(String.prototype, "toLocaleUpperCase").mockImplementation(function (this: string, l) {
      return real.call(this, l ?? "tr");
    });
    expect([onTheServer, initials("ion.pop")]).toEqual(["IP", "IP"]);
  });
});
