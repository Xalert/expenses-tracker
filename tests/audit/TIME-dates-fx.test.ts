// Audit proofs (area TIME): dates, conversion and aggregation. Each `it` asserts the correct behaviour and fails today.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import { budgetPercent } from "@/lib/budgets";
import { monthRange, shiftMonth } from "@/lib/dates";
import { convertMinor } from "@/lib/fx";
import { percentChange, resolveReportPeriod } from "@/lib/reports";
import { getConversion, resetExchangeRatesCache } from "@/server/exchange-rates";
import { getMonthInsights, getMonthTimeline } from "@/server/insights";
import { createTransaction } from "@/server/transactions";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;

beforeEach(async () => {
  db = await useFreshDb();
  resetExchangeRatesCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("TIME-1: convertMinor rounds half-way amounts the wrong way", () => {
  it("TIME-1: 0.29 USD at 1 EUR = 2 USD is exactly 0.145 EUR, which rounds half away from zero to 0.15 EUR", () => {
    const table = { base: "EUR", date: "2026-11-02", rates: { USD: 2 } };
    expect(convertMinor(29, "USD", "EUR", table)).toBe(15);
    expect(convertMinor(-29, "USD", "EUR", table)).toBe(-15);
  });
});

describe("TIME-2: whole-percent figures lose a percent to floating point", () => {
  it("TIME-2: €145 of a €500 budget is 29% spent, and €1,145 against €1,000 is +15% (half away from zero)", () => {
    expect(budgetPercent({ spentMinor: 14500, amountMinor: 50000 })).toBe(29);
    expect(budgetPercent({ spentMinor: 5700, amountMinor: 10000 })).toBe(57);
    expect(percentChange(114500, 100000)).toBe(15);
  });
});

describe("TIME-3: the first supported month (January 1900) crashes the month views", () => {
  it("TIME-3: getMonthTimeline / getMonthInsights for 1900-01 (offered by the month pickers) do not throw", async () => {
    const u = await makeUser(db, "a@example.com");
    const w = await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    await createTransaction(u.id, { walletId: w.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 100, date: "1900-01-05", note: null });
    await expect(getMonthTimeline(u.id, { month: "1900-01", currency: "EUR" })).resolves.toBeDefined();
    await expect(
      getMonthInsights(u.id, { month: "1900-01", currency: "EUR", today: "2026-12-09" }),
    ).resolves.toBeDefined();
  });

  it("TIME-3: /reports?month=1900-01 computes its conversion range without throwing (page.tsx line 163)", () => {
    const period = resolveReportPeriod({ month: "1900-01" }, "2026-12-09");
    expect(period).toEqual({ kind: "month", month: "1900-01" });
    // What src/app/(app)/reports/page.tsx evaluates for every month view, converted or not:
    expect(() => monthRange(shiftMonth("1900-01", -1)).from).not.toThrow();
  });

  it("TIME-3: getConversion for January 1900 (the /categories and /reports?year=1900 converted views) does not throw", async () => {
    const u = await makeUser(db, "b@example.com");
    vi.stubEnv("EXCHANGE_RATES", "true");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ base: "EUR", rates: {} }), { status: 200 })),
    );
    await expect(getConversion(u.id, "1900-01-01", "1900-01-31", Date.UTC(2026, 11, 9, 12))).resolves.toBeDefined();
  });
});

describe("TIME-4: during an outage a date before every stored day is converted at a LATER day's rate", () => {
  it("TIME-4: /reports 2026 with only November's rates stored and the provider down leaves January's USD out", async () => {
    const { getDailyRates } = await import("@/server/exchange-rates");
    const { getYearReport } = await import("@/server/reports");
    const { addDays } = await import("@/lib/dates");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("EXCHANGE_RATES", "true");
    const now = new Date(2026, 10, 9, 12).getTime();
    // A working provider, asked once for 26 Oct – 6 Nov (the week before `from` included; USD = 1 + day / 100).
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const m = /\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?base=EUR$/.exec(url)!;
        const rates: Record<string, Record<string, number>> = {};
        for (let d = m[1]; d <= m[2]; d = addDays(d, 1)) {
          const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
          if (wd !== 0 && wd !== 6) rates[d] = { USD: 1 + Number(d.slice(8)) / 100 };
        }
        return new Response(JSON.stringify({ base: "EUR", rates }), { status: 200 });
      }),
    );
    await getDailyRates("2026-11-02", "2026-11-06", now);
    resetExchangeRatesCache();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));

    const u = await makeUser(db, "c@example.com");
    await createWallet(u.id, { name: "Euro", currency: "EUR", initialBalanceMinor: 0 });
    const usd = await createWallet(u.id, { name: "Dollars", currency: "USD", initialBalanceMinor: 0 });
    await createTransaction(u.id, { walletId: usd.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 10000, date: "2026-01-15", note: null });

    // What /reports does for the year 2026 (the previous and the shown year, one conversion).
    const convert = await getConversion(u.id, "2025-01-01", "2026-12-31", now);
    expect(convert.rates?.incomplete).toBe(true);
    const report = await getYearReport(u.id, { year: "2026", currency: "EUR", today: "2026-11-09", convert });
    // SPEC "Outage": the most recent stored day ON OR BEFORE each date is used; there is none for 15 Jan, so USD is
    // left out and named. Today January is converted at the first stored day's rate (26 Oct, 1.26) instead: 7937.
    expect(report.months[0].expenseMinor).toBe(0);
    expect(report.missingCurrencies).toEqual(["USD"]);
  });
});

describe("TIME-5: a budget in a currency no wallet holds any more stops counting the other currency's spending", () => {
  it("TIME-5: EUR overall budget, EUR wallet deleted, USD spending → the pages pass no conversion and count nothing", async () => {
    const { getMonthBudgets, setBudget } = await import("@/server/budgets");
    const { deleteWallet, listWallets } = await import("@/server/wallets");
    const u = await makeUser(db, "d@example.com");
    const eur = await createWallet(u.id, { name: "Euro", currency: "EUR", initialBalanceMinor: 0 });
    const usd = await createWallet(u.id, { name: "Dollars", currency: "USD", initialBalanceMinor: 0 });
    await setBudget(u.id, { categoryId: null, currency: "EUR", amountMinor: 10000 });
    await deleteWallet(u.id, eur.id); // no entries, so allowed; the budget stays (DECISIONS "Known gaps")
    await createTransaction(u.id, { walletId: usd.id, kind: "expense", categoryId: u.cat("Food"), amountMinor: 5000, date: "2026-11-03", note: null });

    // Rates exist (1 EUR = 2 USD), as getConversion would return them.
    const conversion = { rates: { base: "EUR", days: [{ date: "2026-11-02", rates: { USD: 2 } }] }, manual: [] };
    // The pages' rule, copied from src/app/(app)/page.tsx:166-176 (and categories/page.tsx): convert only when the user
    // holds more than one currency (archived wallets included).
    const allHeld = new Set((await listWallets(u.id, { includeArchived: true })).map((w) => w.currency));
    const convert = allHeld.size > 1 ? conversion : undefined;
    const month = await getMonthBudgets(u.id, { month: "2026-11", today: "2026-11-20", convert });
    // DECISIONS "Known gaps": such a budget "keeps working (its progress converts as usual)": $50 = €25.
    expect(month.budgets[0]).toMatchObject({ spentMinor: 2500, missingCurrencies: [] });
  });
});

describe("TIME-6: the same converted month has two different totals (Overview vs /reports month view)", () => {
  it("TIME-6: getMonthInsights and getMonthReport agree on the month's converted expenses", async () => {
    const { getMonthReport } = await import("@/server/reports");
    const u = await makeUser(db, "e@example.com");
    await createWallet(u.id, { name: "Euro", currency: "EUR", initialBalanceMinor: 0 });
    const usd = await createWallet(u.id, { name: "Dollars", currency: "USD", initialBalanceMinor: 0 });
    // Three categories, one date: $3.33 + $3.33 + $3.33 at 1 EUR = 2 USD.
    for (const name of ["Food", "Transport", "Bills"]) {
      await createTransaction(u.id, { walletId: usd.id, kind: "expense", categoryId: u.cat(name), amountMinor: 333, date: "2026-11-03", note: null });
    }
    const convert = { rates: { base: "EUR", days: [{ date: "2026-11-02", rates: { USD: 2 } }] }, manual: [] };
    const overview = await getMonthInsights(u.id, { month: "2026-11", currency: "EUR", today: "2026-11-20", convert });
    const report = await getMonthReport(u.id, { month: "2026-11", currency: "EUR", today: "2026-11-20", convert });
    // Overview: $9.99 → €5.00 (4.995 rounded once). Reports: 3 × round(1.665) = 3 × €1.67 = €5.01.
    expect(report.totals.expenseMinor).toBe(overview.expenseMinor);
  });
});
