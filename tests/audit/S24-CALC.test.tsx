// Audit proofs (sweep of 2026-12-24, area CALC): amounts, conversion, reports. Each `it` asserts the correct
// behaviour. The pages are the real ones, rendered to plain text; `fetch` is a stub standing in for the rate provider.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: 0, timeZone: "UTC" as string | null, group: undefined as string | undefined }));
vi.mock("@/lib/auth", () => {
  const user = async () => ({ id: session.userId, timeZone: session.timeZone, displayName: "Alice", username: "alice" });
  return { requireUser: user, getCurrentUser: user };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "et_wallet_group" && session.group ? { value: session.group } : undefined) }),
  headers: async () => new Headers(),
}));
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

import CategoriesPage from "@/app/(app)/categories/page";
import OverviewPage from "@/app/(app)/page";
import RatesPage from "@/app/(app)/rates/page";
import { updateRecurringAction } from "@/app/(app)/recurring/actions";
import EditRecurringPage from "@/app/(app)/recurring/[id]/edit/page";
import ReportsPage from "@/app/(app)/reports/page";
import TransactionsPage from "@/app/(app)/transactions/page";
import WalletsPage from "@/app/(app)/wallets/page";
import type { DB } from "@/db";
import { addDays, formatDate } from "@/lib/dates";
import { convertMinor, tableFor, tableOn } from "@/lib/fx";
import { getDailyRates, resetExchangeRatesCache } from "@/server/exchange-rates";
import { setManualRate } from "@/server/manual-rates";
import { createRecurringEntry, getRecurring, materializeDueRecurring, pauseRecurring, updateRecurring } from "@/server/recurring";
import { createTransaction, listTransactions } from "@/server/transactions";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
let u: Awaited<ReturnType<typeof makeUser>>;

const text = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const html = async (Page: unknown, params: Record<string, string> = {}) =>
  renderToStaticMarkup(await (Page as (p: unknown) => Promise<ReactElement>)({ searchParams: Promise.resolve(params) }));
const page = async (Page: unknown, params?: Record<string, string>) => text(await html(Page, params));

/** A provider that answers every asked weekday up to the server's today with `rates`. Returns the requests made. */
function provider(rates: (date: string) => Record<string, number> = () => ({ USD: 1.25 })) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      const m = /\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?base=EUR$/.exec(url)!;
      const out: Record<string, Record<string, number>> = {};
      const today = new Date().toISOString().slice(0, 10);
      for (let d = m[1]; d <= m[2] && d <= today; d = addDays(d, 1)) {
        if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) out[d] = rates(d);
      }
      return new Response(JSON.stringify({ base: "EUR", rates: out }), { status: 200 });
    }),
  );
  return calls;
}

const wallet = (currency: string, groupId?: number) =>
  createWallet(u.id, { name: `${currency} wallet`, currency, initialBalanceMinor: 0, groupId });
const spend = (walletId: number, amountMinor: number, date: string, category = "Food") =>
  createTransaction(u.id, { walletId, kind: "expense", categoryId: u.cat(category), amountMinor, date });

beforeEach(async () => {
  db = await useFreshDb();
  u = await makeUser(db, "a@example.com");
  session.userId = u.id;
  session.group = undefined;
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
  vi.resetModules();
});

describe("CALC-1: a currency's decimals came from the runtime's Intl", () => {
  /** Another engine's `Intl`: the same but for the digits of some currencies. */
  function otherEngine(digits: Record<string, number>) {
    const real = Intl.NumberFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.NumberFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.NumberFormat) {
      const o = real.call(this);
      return o.style === "currency" && o.currency! in digits ? { ...o, maximumFractionDigits: digits[o.currency!] } : o;
    });
  }

  it("CALC-1: a stored amount reads the same in every browser and after a Node upgrade", async () => {
    vi.resetModules();
    const server = await import("@/lib/money");
    // Firefox, Safari and Node up to 24.13 give HUF 2 decimals, Node 24.14 and Chrome 0; Chrome and Node up to 24.13
    // give RSD 0, Node 24.14, Firefox and Safari 2.
    const engines = [{ HUF: 0, RSD: 2 }, { HUF: 2, RSD: 2 }, { HUF: 0, RSD: 0 }, { HUF: 2, RSD: 0 }];
    for (const currency of ["HUF", "RSD"]) {
      const minor = server.parseAmount("60000", currency)!;
      for (const digits of engines) {
        vi.resetModules();
        otherEngine(digits);
        const other = await import("@/lib/money");
        const ctx = `${currency} in an engine with ${JSON.stringify(digits)}`;
        expect(other.formatMoney(minor, currency), ctx).toBe(server.formatMoney(minor, currency));
        // What the budget form offers, saved unchanged: the server must read back the same amount.
        expect(server.parseAmount(other.minorToInputValue(minor, currency), currency), ctx).toBe(minor);
        vi.restoreAllMocks();
      }
    }
  });
});

describe("CALC-2: the day strip two or more months ahead had no rates", () => {
  it("CALC-2: a month ahead converts at the latest rates, like next month does", async () => {
    provider();
    const eur = await wallet("EUR");
    const usd = await wallet("USD");
    for (const month of ["2027-01", "2027-02", "2027-06"]) {
      await spend(eur.id, 1000, `${month}-15`);
      await spend(usd.id, 5000, `${month}-15`);
    }
    // 10.00 EUR + 50.00 USD at 1.25.
    expect(await page(TransactionsPage, { month: "2027-01" })).toContain("€50.00 in January 2027");
    for (const [month, label] of [["2027-02", "€50.00 in February 2027"], ["2027-06", "€50.00 in June 2027"]]) {
      const strip = await page(TransactionsPage, { month });
      expect(strip).toContain(label);
      expect(strip).not.toContain("Exchange rates are not available now");
      expect(strip).not.toContain("Not included");
    }
  });
});

describe("CALC-3: the notes about an own rate that starts inside the shown month", () => {
  const PAGES = [
    ["Overview", OverviewPage, {}],
    ["Reports", ReportsPage, { month: "2026-12" }],
    ["Categories", CategoriesPage, {}],
    ["Transactions", TransactionsPage, {}],
  ] as const;

  it("CALC-3: they do not say that KWD has no rate or is not included when it has one and is", async () => {
    provider();
    const eur = await wallet("EUR");
    const kwd = await wallet("KWD");
    await spend(eur.id, 1000, "2026-12-02");
    await spend(kwd.id, 10_000, "2026-12-03");
    await spend(kwd.id, 20_000, "2026-12-24");
    // "Enter a rate for KWD", saved with the date the form offers (today).
    await setManualRate(u.id, { currency: "KWD", base: "EUR", effectiveDate: "2026-12-24", rate: "3" });
    for (const [name, Page, params] of PAGES) {
      const shown = await page(Page, { currency: "EUR", ...params });
      // €10.00 + KWD 20.000 at 3 = €70.00: KWD is included from the 24th on; only the 3rd is not.
      expect(shown, name).toContain("€70.00");
      expect(shown, name).not.toContain("Not included: wallets in KWD.");
      expect(shown, name).toContain("No exchange rate for KWD before 24 Dec 2026. Not included: KWD entries before that day.");
    }
  });

  it("CALC-3: seen in KWD, they do not blame EUR (the provider's own base)", async () => {
    provider();
    const eur = await wallet("EUR");
    const kwd = await wallet("KWD");
    await spend(eur.id, 1000, "2026-12-02");
    await spend(kwd.id, 20_000, "2026-12-24");
    await setManualRate(u.id, { currency: "KWD", base: "EUR", effectiveDate: "2026-12-24", rate: "3" });
    for (const [name, Page, params] of PAGES) {
      const shown = await page(Page, { currency: "KWD", ...params });
      expect(shown, name).not.toContain("No exchange rate for EUR");
      expect(shown, name).toContain("No exchange rate for KWD before 24 Dec 2026. Not included: EUR entries before that day.");
      expect(shown, name).toContain("Enter a rate for KWD");
    }
  });
});

describe("CALC-4: a rate missing only in the comparison month was reported for the shown month", () => {
  it("CALC-4: the shown month's KWD spending is included, so no note says that it is not", async () => {
    provider();
    const eur = await wallet("EUR");
    const kwd = await wallet("KWD");
    await spend(eur.id, 1000, "2026-12-02");
    await spend(kwd.id, 10_000, "2026-12-03");
    await spend(kwd.id, 10_000, "2026-11-20");
    await setManualRate(u.id, { currency: "KWD", base: "EUR", effectiveDate: "2026-12-01", rate: "3" });
    for (const [name, Page, params, compares] of [
      ["Overview", OverviewPage, {}, true],
      ["Reports", ReportsPage, { month: "2026-12" }, true],
      ["Transactions", TransactionsPage, {}, false],
    ] as const) {
      const shown = await page(Page, { currency: "EUR", ...params });
      expect(shown, name).toContain("€40.00"); // 10 EUR + 10 KWD at 3
      expect(shown, name).not.toContain("Not included: wallets in KWD.");
      // Where the month is compared with November, the note says what the comparison lacks; the strip compares nothing.
      const note = "No exchange rate for KWD before 1 Dec 2026. Not included: KWD entries before that day.";
      expect(shown.includes(note), name).toBe(compares);
      expect(shown.includes("Enter a rate for KWD"), name).toBe(compares);
    }
  });

  it("CALC-4: in an outage that only touches the month before, nor does a month whose own days are all stored", async () => {
    provider();
    const eur = await wallet("EUR");
    const usd = await wallet("USD");
    for (const date of ["2026-10-05", "2026-11-10"]) {
      await spend(eur.id, 1000, date);
      await spend(usd.id, 5000, date);
    }
    await page(OverviewPage, { currency: "EUR" }); // December: stores the days from 25 October on
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    const shown = await page(OverviewPage, { currency: "EUR", month: "2026-11" });
    expect(shown).toContain("€50.00 spent"); // 10 EUR + 50 USD at 1.25
    expect(shown).not.toContain("Not included: wallets in USD.");
    // Every day of November has its own rate: nothing stands in for anything.
    expect(shown).not.toContain("stand in for later days");
  });
});

describe("CALC-5: 'Enter a rate for …' led to a page that takes none", () => {
  it("CALC-5: a currency the provider quotes today but not in the shown month can be given a rate on /rates", async () => {
    // The ECB published no krona rate from December 2008 to the end of January 2018.
    provider((d): Record<string, number> => (d > "2008-12-09" && d < "2018-02-01" ? { USD: 1.25 } : { USD: 1.25, ISK: 145 }));
    const eur = await wallet("EUR");
    const isk = await wallet("ISK");
    await spend(eur.id, 1000, "2015-06-02");
    await spend(isk.id, 10_000, "2015-06-03");
    const shown = await html(OverviewPage, { currency: "EUR", month: "2015-06" });
    // Follow the note's own link.
    const link = /<a[^>]*href="([^"]+)"[^>]*>Enter a rate for ISK<\/a>/.exec(shown)![1].replace(/&amp;/g, "&");
    const rates = await page(RatesPage, Object.fromEntries(new URL(link, "http://app").searchParams));
    expect(rates).not.toContain("there is nothing to enter");
    expect(rates).toContain("ISK · Icelandic Kr");
  });
});

describe("CALC-6: wallets of an archived group still chose the currency", () => {
  it("CALC-6: /wallets has no empty '$0.00' section, and a month without entries opens in an active wallet's currency", async () => {
    provider();
    const business = await createWalletGroup(u.id, { name: "Business" });
    const eur = await wallet("EUR");
    const usd = await wallet("USD", business.id);
    await spend(eur.id, 1000, "2026-10-02");
    for (const day of ["01", "02", "03"]) await spend(usd.id, 1000, `2026-10-${day}`);
    await archiveWalletGroup(u.id, business.id);
    expect(await page(WalletsPage)).not.toContain("Total in USD");
    // December has no entry yet: the active wallet's currency, not the archived group's.
    expect(await page(OverviewPage)).toContain("December 2026 · EUR");
  });
});

describe("CALC-7: /reports rounded a row per wallet group and category", () => {
  it("CALC-7: a category and a group show the amount that /categories and the group's own report show", async () => {
    provider(() => ({ USD: 2 }));
    const business = await createWalletGroup(u.id, { name: "Business" });
    await wallet("EUR");
    await wallet("EUR", business.id);
    const usd = await wallet("USD");
    const usdBiz = await wallet("USD", business.id);
    // Food: 3.33 USD in each group on one day = 6.66 USD = 3.33 EUR (each half alone rounds up to 1.67).
    await spend(usd.id, 333, "2026-12-02", "Food");
    await spend(usdBiz.id, 333, "2026-12-02", "Food");
    // Bills in the Business group: with Food there, 6.66 USD = 3.33 EUR for the group.
    await spend(usdBiz.id, 333, "2026-12-02", "Bills");
    const params = { currency: "EUR", month: "2026-12" };
    const categories = await page(CategoriesPage, params);
    expect(categories).toMatch(/Food · 2 this month · 2 in all €3\.33/);
    const report = await page(ReportsPage, params);
    expect(report).toMatch(/Food \d+% €3\.33/);
    session.group = String(business.id);
    expect(await page(ReportsPage, params)).toMatch(/Expenses €3\.33/);
    session.group = undefined;
    expect(report).toMatch(/Business €3\.33/);
  });
});

describe("CALC-8: exact halves were still rounded down", () => {
  it("CALC-8: 12.50 EUR at 1.134 USD is exactly 14.175 USD, which rounds half away from zero to 14.18", () => {
    const at = (rates: Record<string, number>) => ({ base: "EUR", date: "2026-12-24", rates });
    expect(convertMinor(1250, "EUR", "USD", at({ USD: 1.134 }))).toBe(1418);
    expect(convertMinor(72500, "EUR", "RON", at({ RON: 4.9514 }))).toBe(358977);
    // An own rate: 5.00 MDL at "1 MDL = 0.051 EUR" is exactly 0.255 EUR.
    const own = tableFor({ rates: null, manual: [{ currency: "MDL", base: "EUR", effectiveDate: "2026-01-01", rate: 0.051 }] }, "2026-12-24");
    expect(convertMinor(500, "MDL", "EUR", own)).toBe(26);
  });
});

describe("CALC-9: rates fetched while the server's clock was ahead stayed final", () => {
  it("CALC-9: once the clock is right again, the days are asked for again", async () => {
    let real = "2026-12-24"; // the provider's own day, whatever this server's clock says
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const m = /\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?base=EUR$/.exec(url)!;
        const rates: Record<string, Record<string, number>> = {};
        for (let d = m[1]; d <= m[2] && d <= real; d = addDays(d, 1)) {
          if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) rates[d] = { USD: d < "2026-12-28" ? 1.25 : 1.5 };
        }
        return new Response(JSON.stringify({ base: "EUR", rates }), { status: 200 });
      }),
    );
    await getDailyRates("2026-12-01", "2026-12-31", Date.parse("2027-01-24T12:00:00Z")); // a month ahead
    real = "2026-12-30";
    const rates = await getDailyRates("2026-12-01", "2026-12-31", Date.parse("2026-12-30T20:00:00Z"));
    expect(tableOn(rates, "2026-12-30")).toMatchObject({ date: "2026-12-30", rates: { USD: 1.5 } });
  });
});

describe("CALC-15: a server clock in a zone ahead of UTC", () => {
  it("CALC-15: just after the server's midnight, the provider is not asked for a day that has not begun for it", async () => {
    // The server's local date runs two hours ahead of UTC.
    const ahead = (d: Date) => new Date(d.getTime() + 2 * 3_600_000);
    vi.spyOn(Date.prototype, "getFullYear").mockImplementation(function (this: Date) { return ahead(this).getUTCFullYear(); });
    vi.spyOn(Date.prototype, "getMonth").mockImplementation(function (this: Date) { return ahead(this).getUTCMonth(); });
    vi.spyOn(Date.prototype, "getDate").mockImplementation(function (this: Date) { return ahead(this).getUTCDate(); });
    const at = (iso: string) => {
      vi.setSystemTime(new Date(iso));
      return getDailyRates("2026-12-01", "2026-12-31", Date.parse(iso));
    };
    // As Frankfurter answers: a range that starts after today (UTC) does not exist.
    provider();
    const answers = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      /v1\/(\S{10})\.\./.exec(url)![1] > new Date().toISOString().slice(0, 10)
        ? new Response('{"message":"not found"}', { status: 404 })
        : answers(url),
    ));
    expect((await at("2026-12-23T21:30:00Z"))?.unanswered).toBeUndefined(); // 23:30 on the server
    expect((await at("2026-12-23T22:30:00Z"))?.unanswered).toBeUndefined(); // 00:30, still the 23rd in UTC
  });
});

describe("CALC-10: /reports said 'nothing in November' when November only had nothing by the same day", () => {
  it("CALC-10: a salary on the 25th and a rent on the 28th of last month are not nothing", async () => {
    const eur = await wallet("EUR");
    const income = (amountMinor: number, date: string) =>
      createTransaction(u.id, { walletId: eur.id, kind: "income", categoryId: u.cat("Salary"), amountMinor, date });
    await income(300_000, "2026-11-25");
    await spend(eur.id, 90_000, "2026-11-28", "Housing");
    await income(500, "2026-12-03");
    await spend(eur.id, 1000, "2026-12-02");
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    const month = await page(ReportsPage, { month: "2026-12" });
    expect(month).toContain("against the same days of November (1 – 10 Dec)");
    expect(month).not.toContain("nothing in November");
    // The year view, the same: 2025 only has an entry after 10 December.
    await spend(eur.id, 5000, "2025-12-20");
    expect(await page(ReportsPage, { year: "2026" })).not.toContain("nothing in 2025");
  });
});

describe("CALC-11: /reports said there are no entries when they only have no rate", () => {
  it("CALC-11: a month whose only expense is in a currency without a rate is not 'no income or expense'", async () => {
    provider();
    await wallet("EUR");
    const kwd = await wallet("KWD");
    await spend(kwd.id, 5000, "2026-11-05");
    for (const params of [{ month: "2026-11" }, { year: "2026" }] as Record<string, string>[]) {
      const shown = await page(ReportsPage, { currency: "EUR", ...params });
      expect(shown).toContain("Not included: wallets in KWD.");
      expect(shown).not.toMatch(/There is no income or expense dated in/);
    }
  });
});

describe("CALC-12: an ended rule that had been paused did not continue", () => {
  it("CALC-12: given a next date, an ended rule is active and creates its entries", async () => {
    const eur = await wallet("EUR");
    const { rule } = await createRecurringEntry(
      u.id,
      { walletId: eur.id, kind: "expense", categoryId: u.cat("Bills"), amountMinor: 1000, date: "2026-12-01" },
      { frequency: "monthly" },
      "2026-12-24",
    );
    await pauseRecurring(u.id, rule.id);
    const same = { walletId: eur.id, categoryId: u.cat("Bills"), amountMinor: 1000, frequency: "monthly", interval: 1 } as const;
    // "Until" before the next entry ends it: the page says "Ended".
    const ended = await updateRecurring(u.id, rule.id, { ...same, nextDate: "2027-01-01", endDate: "2026-12-24" }, "2026-12-24");
    expect(ended.status).toBe("ended");
    const again = await updateRecurring(u.id, rule.id, { ...same, nextDate: "2026-12-28", endDate: null }, "2026-12-24");
    expect(again.status).toBe("active");
    expect(await materializeDueRecurring(u.id, "2026-12-28")).toEqual({ created: 1, paused: 0 });
  });
});

describe("CALC-13: an edit form opened before the next date and saved on it entered that day twice", () => {
  it("CALC-13: saving a new amount makes no second entry for the day and keeps the schedule on the 31st", async () => {
    vi.setSystemTime(new Date("2026-11-29T23:50:00Z"));
    const eur = await wallet("EUR");
    const { rule } = await createRecurringEntry(
      u.id,
      { walletId: eur.id, kind: "expense", categoryId: u.cat("Bills"), amountMinor: 90000, date: "2026-10-31" },
      { frequency: "monthly" },
      "2026-11-29",
    );
    // The page as opened that evening: "Next entry" is the next day, and the user only types another amount.
    const opened = renderToStaticMarkup(
      (await EditRecurringPage({ params: Promise.resolve({ id: String(rule.id) }) })) as ReactElement,
    );
    const inputValue = (name: string) => /\bvalue="([^"]*)"/.exec(new RegExp(`<input\\b[^>]*name="${name}"[^>]*>`).exec(opened)![0])![1];
    expect(inputValue("nextDate")).toBe("2026-11-30");
    const form = new FormData();
    const typed = { walletId: eur.id, categoryId: u.cat("Bills"), amount: "950.00", note: "", frequency: "monthly", interval: 1, endDate: "" };
    for (const [name, value] of Object.entries(typed)) form.set(name, String(value));
    for (const name of ["nextDate", "shownNextDate"]) form.set(name, inputValue(name));

    vi.setSystemTime(new Date("2026-11-30T00:10:00Z"));
    await materializeDueRecurring(u.id, "2026-11-30"); // what `requireUser()` does first in every action (mocked here)
    await updateRecurringAction(rule.id, {}, form).catch((err: Error) => expect(err.message).toMatch(/^redirect /));

    const made = (await listTransactions(u.id, { limit: 50 })).items.map((t) => t.date).sort();
    expect(made).toEqual(["2026-10-31", "2026-11-30"]);
    expect((await getRecurring(u.id, rule.id))!.nextDate).toBe("2026-12-31");
  });

  it("CALC-13: another rhythm continues after that day, and a date the user did choose is taken", async () => {
    const eur = await wallet("EUR");
    const { rule } = await createRecurringEntry(
      u.id,
      { walletId: eur.id, kind: "expense", categoryId: u.cat("Bills"), amountMinor: 90000, date: "2026-11-24" },
      { frequency: "monthly" },
      "2026-12-23",
    );
    await materializeDueRecurring(u.id, "2026-12-24");
    const same = { walletId: eur.id, categoryId: u.cat("Bills"), amountMinor: 90000, interval: 1, endDate: null };
    const dates = async () => (await listTransactions(u.id, { limit: 50 })).items.map((t) => t.date).sort();
    // Opened on the 23rd showing the 24th, saved on the 24th as a weekly entry: the 24th is made, the next is the 31st.
    const opened = { nextDate: "2026-12-24", shownNextDate: "2026-12-24" };
    const weekly = await updateRecurring(u.id, rule.id, { ...same, ...opened, frequency: "weekly" }, "2026-12-24");
    expect(weekly.nextDate).toBe("2026-12-31");
    expect(await dates()).toEqual(["2026-11-24", "2026-12-24"]);
    // The form now shows the 31st; the user picks today, and gets an entry today.
    await updateRecurring(u.id, rule.id, { ...same, frequency: "weekly", nextDate: "2026-12-24", shownNextDate: "2026-12-31" }, "2026-12-24");
    expect(await dates()).toEqual(["2026-11-24", "2026-12-24", "2026-12-24"]);
  });
});

describe("CALC-14: a date in September reads differently in Safari, so a form that shows one was rebuilt on load", () => {
  it("CALC-14: a date is written the same whatever month names the runtime has", () => {
    const onTheServer = formatDate("2026-09-05");
    // Short month names are the engine's: September is "Sept" in Node, Chromium and Firefox, "Sep" in Safari.
    const proto = Intl.DateTimeFormat.prototype as { format: unknown };
    const real = Object.getOwnPropertyDescriptor(proto, "format")!.get!;
    vi.spyOn(proto, "format", "get").mockImplementation(function (this: unknown) {
      const format = real.call(this) as (date?: Date) => string;
      return (date?: Date) => format(date).replace(/\bSept\b/, "Sep");
    });
    expect(formatDate("2026-09-05")).toBe(onTheServer);
  });
});
