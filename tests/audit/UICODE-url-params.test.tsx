// Audit UICODE: hostile URL values that the pages pass straight into services. Each `it` asserts the correct
// behaviour (no crash: an empty result), so it fails today.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import { listFilters, parseListParams } from "@/components/transactions/list-params";
import { listTransactions } from "@/server/transactions";
import { getMonthInsights, getMonthTimeline } from "@/server/insights";
import { createWallet } from "@/server/wallets";
import { isValidPeriodMonth, monthRange, shiftMonth } from "@/lib/dates";
import { resolveReportPeriod } from "@/lib/reports";
import { getDailyRates, resetExchangeRatesCache } from "@/server/exchange-rates";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
  resetExchangeRatesCache();
});

describe("UICODE: URL ids and months", () => {
  it("UICODE-1: /transactions?wallet=3000000000 lists nothing instead of throwing (the parser drops the id)", async () => {
    const u = await makeUser(db, "a@example.com");
    // What src/app/(app)/transactions/page.tsx:68-91 does with the URL. An id past a Postgres integer is dropped like
    // any other invalid value.
    const params = parseListParams({ wallet: "3000000000" });
    expect(params.wallet).toBeUndefined();
    const filters = listFilters(params, "2026-12");
    await expect(listTransactions(u.id, { ...filters, limit: 50, offset: 0 })).resolves.toMatchObject({ total: 0 });
  });

  it("UICODE-1b: /transactions?category=3000000000 lists nothing instead of throwing", async () => {
    const u = await makeUser(db, "a@example.com");
    const filters = listFilters(parseListParams({ category: "3000000000" }), "2026-12");
    await expect(listTransactions(u.id, { ...filters, limit: 50, offset: 0 })).resolves.toMatchObject({ total: 0 });
  });

  it("UICODE-2: /?month=1900-01 is treated as an invalid month; the first period month's insights work", async () => {
    const u = await makeUser(db, "a@example.com");
    await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    // src/app/(app)/page.tsx parses ?month with isValidPeriodMonth (an earlier month falls back to the current one).
    expect(isValidPeriodMonth("1900-01")).toBe(false);
    await expect(getMonthInsights(u.id, { month: "1901-01", currency: "EUR", today: "2026-12-09" })).resolves.toBeTruthy();
  });

  it("UICODE-2b: the month chart for the first period month (1901-01) does not crash", async () => {
    const u = await makeUser(db, "a@example.com");
    await expect(getMonthTimeline(u.id, { month: "1901-01", currency: "EUR" })).resolves.toBeTruthy();
  });
});


describe("UICODE: /reports at the first period", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("UICODE-2d: ?month=1900-01 falls back to the year view; the conversion start for ?month=1901-01 does not throw", () => {
    expect(resolveReportPeriod({ month: "1900-01" }, "2026-12-09")).toEqual({ kind: "year", year: "2026" });
    // src/app/(app)/reports/page.tsx, run whenever the user holds two currencies and the view is "All in".
    expect(() => monthRange(shiftMonth("1901-01", -1)).from).not.toThrow();
  });

  it("UICODE-2e: ?year=1900 falls back to the current year; the conversion range of 1901 (from 1900-01-01) does not throw", async () => {
    expect(resolveReportPeriod({ year: "1900" }, "2026-12-09")).toEqual({ kind: "year", year: "2026" });
    vi.stubEnv("EXCHANGE_RATES", "true");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ base: "EUR", rates: {} }), { status: 200 })));
    // The week of rates before `from` stops at 1900-01-01 instead of reaching an invalid 1899 date.
    await expect(getDailyRates("1900-01-01", "1901-12-31", Date.parse("2026-12-09T12:00:00Z"))).resolves.not.toThrow();
  });
});
