// Audit UICODE: hostile URL values that the pages pass straight into services. Each `it` asserts the correct
// behaviour (no crash: an empty result), so it fails today.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { listFilters, parseListParams } from "@/components/transactions/list-params";
import { listTransactions } from "@/server/transactions";
import { getMonthInsights, getMonthTimeline } from "@/server/insights";
import { createWallet } from "@/server/wallets";
import { monthRange, shiftMonth } from "@/lib/dates";
import { getDailyRates } from "@/server/exchange-rates";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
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

  it("UICODE-2: /?month=1900-01 (a valid month) does not crash the Overview's insights", async () => {
    const u = await makeUser(db, "a@example.com");
    await createWallet(u.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 });
    // src/app/(app)/page.tsx accepts any isValidMonth (1900-01 .. 2999-12) and calls these for that month.
    await expect(getMonthInsights(u.id, { month: "1900-01", currency: "EUR", today: "2026-12-09" })).resolves.toBeTruthy();
  });

  it("UICODE-2b: the month chart for 1900-01 does not crash", async () => {
    const u = await makeUser(db, "a@example.com");
    await expect(getMonthTimeline(u.id, { month: "1900-01", currency: "EUR" })).resolves.toBeTruthy();
  });
});


describe("UICODE: /reports at the 1900 edge", () => {
  it("UICODE-2d: reports page line 163, the conversion start for ?month=1900-01, does not throw", () => {
    // src/app/(app)/reports/page.tsx:163, run whenever the user holds two currencies and the view is "All in".
    expect(() => monthRange(shiftMonth("1900-01", -1)).from).not.toThrow();
  });

  it("UICODE-2e: /reports?year=1900 (the year stepper goes down to 1900): the conversion range does not throw", async () => {
    // src/app/(app)/reports/page.tsx:163 → convertFrom "1899-01-01" → getConversion → getDailyRates → addDays throws
    // before any fetch (src/server/exchange-rates.ts:176). EXCHANGE_RATES is on by default.
    await expect(getDailyRates("1899-01-01", "1900-12-31", Date.parse("2026-12-09T12:00:00Z"))).resolves.not.toThrow();
  });
});
