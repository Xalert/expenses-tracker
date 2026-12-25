// Proofs of the findings of the code review of the audit branch (REVIEW-1 … REVIEW-6; REVIEW-5, the test timeouts,
// has no proof test). One `it` per finding, named by its ID.
import { strToU8, zipSync } from "fflate";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetForm } from "@/components/categories/budget-form";
import { heldCurrencies } from "@/lib/budgets";
import { IMPORT_MAX_BYTES } from "@/lib/constants";
import { RateLimiter, setPasswordLimiters } from "@/lib/rate-limit";
import { addDays } from "@/lib/dates";
import { RATES_BASE_URL, getDailyRates, resetExchangeRatesCache } from "@/server/exchange-rates";
import { expandUploads, zipEntryHead } from "@/server/import-upload";
import { proxy } from "@/proxy";
import { useFreshDb } from "../helpers";

vi.mock("@/app/(app)/categories/actions", () => ({
  setBudgetAction: async () => ({}),
  removeBudgetAction: async () => ({}),
}));
vi.mock("@/lib/auth", () => ({ createSession: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back() {}, refresh() {}, push() {} }),
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

const { loginAction } = await import("@/app/(auth)/login/actions");
const { registerAction } = await import("@/app/(auth)/register/actions");

beforeEach(async () => {
  await useFreshDb();
  resetExchangeRatesCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

describe("REVIEW findings", () => {
  it("REVIEW-1: the budget editor gets each held currency once, sorted, whatever the wallets' order", () => {
    // Two EUR wallets: one currency, so the form has a hidden field, not a select listing EUR twice.
    const twoEur = heldCurrencies([{ currency: "EUR" }, { currency: "EUR" }]);
    expect(twoEur).toEqual(["EUR"]);
    const html = renderToStaticMarkup(
      <BudgetForm target={null} subject="all spending" budget={undefined} currencies={twoEur} defaultCurrency={null} onDone={() => {}} />,
    );
    expect(html).not.toContain("<select");
    expect(html).toContain('type="hidden" name="currency" value="EUR"');

    // USD before EUR in wallet order: the list (and so the default) is alphabetical.
    const mixed = heldCurrencies([{ currency: "USD" }, { currency: "EUR" }, { currency: "USD" }]);
    expect(mixed).toEqual(["EUR", "USD"]);
    const select = renderToStaticMarkup(
      <BudgetForm target={null} subject="all spending" budget={undefined} currencies={mixed} defaultCurrency={null} onDone={() => {}} />,
    );
    expect(select.match(/<option/g)).toHaveLength(2);
    expect(select).toMatch(/<option value="EUR" selected="">/);
  });

  it("REVIEW-2: a large Server Action or form post outside /data is refused, and over-long sign-in fields never reach the limiter", async () => {
    const post = (path: string, headers: Record<string, string>) => new NextRequest(`http://localhost${path}`, { method: "POST", headers });
    const big = String(2 * 1024 * 1024);
    for (const req of [
      post("/login", { "next-action": "abc", "content-length": big }),
      post("/register", { "content-type": "application/x-www-form-urlencoded", "content-length": big }),
      post("/transactions/new", { "content-type": "multipart/form-data; boundary=x", "content-length": big }),
    ]) {
      const res = proxy(req);
      expect(res.status).toBe(413);
      expect(res.headers.get("content-type")).toBe("text/plain");
      expect(await res.text()).toBe("The request is too large.");
    }
    // Small posts, posts without a Content-Length and import uploads to /data go on.
    expect(proxy(post("/login", { "next-action": "abc", "content-length": "500" })).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(post("/login", { "next-action": "abc" })).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(post("/data", { "next-action": "abc", "content-length": String(30 * 1024 * 1024) })).headers.get("x-middleware-next")).toBe("1");

    // Sign-in: a 2 MB identifier, or an over-long password, gets the ordinary answer and holds no limiter key.
    vi.stubEnv("TRUST_PROXY", "1");
    const limits = {
      identifier: new RateLimiter({ limit: 5, windowMs: 60_000 }),
      address: new RateLimiter({ limit: 30, windowMs: 60_000 }),
    };
    setPasswordLimiters(limits);
    const huge = "a".repeat(2 * 1024 * 1024);
    expect(await loginAction({}, fd({ identifier: huge, password: "password1" }))).toMatchObject({
      message: "Invalid user ID, email or password",
    });
    expect(await loginAction({}, fd({ identifier: "ana", password: "p".repeat(5000) }))).toMatchObject({
      message: "Invalid user ID, email or password",
    });
    expect(limits.identifier.size).toBe(0);
    expect(limits.address.size).toBe(0);
    setPasswordLimiters(undefined);

    // Register caps the password and the email too.
    const reg = await registerAction({}, fd({ username: "ana", password: "p".repeat(5000), email: `${"e".repeat(400)}@example.com` }));
    expect(reg.fieldErrors?.password).toBe("Use at most 1024 characters.");
    expect(reg.fieldErrors?.email).toBe("Use at most 320 characters.");
  });

  it("REVIEW-3: days before the provider's first day (1999-01-04) are never asked for and are not a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url) => {
      const m = /\/v1\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\?base=EUR$/.exec(url);
      if (!m || m[2] < "1999-01-04") return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
      const rates: Record<string, Record<string, number>> = {};
      for (let d = m[1] < "1999-01-04" ? "1999-01-04" : m[1]; d <= m[2]; d = addDays(d, 1)) {
        const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
        if (wd !== 0 && wd !== 6) rates[d] = { USD: 1.1 };
      }
      return new Response(JSON.stringify({ base: "EUR", rates }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const now = new Date(2026, 10, 9, 12).getTime();

    const early = await getDailyRates("1998-01-01", "1998-12-31", now);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(early?.unanswered).toBeUndefined();
    // Not a failure: today's rates are still fetched at once.
    const today = await getDailyRates("2026-11-09", "2026-11-09", now);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(today?.unanswered).toBeUndefined();

    // A range that straddles the first day asks from it only.
    const straddling = await getDailyRates("1998-12-28", "1999-01-08", now);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(`${RATES_BASE_URL}1999-01-04..1999-01-08?base=EUR`);
    expect(straddling?.unanswered).toBeUndefined();
    expect(straddling?.days[0].date).toBe("1999-01-04");
    // Asked again: nothing is missing any more.
    await getDailyRates("1998-12-28", "1999-01-08", now);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("REVIEW-4: port 5433 and database `expenses` may be the real data on any host; the demo, e2e and Docker databases are not", async () => {
    const { databaseUrlProblem, mayBeDefaultDevDatabase } = await import("../../scripts/reset-password.mjs");
    for (const host of ["127.1", "localhost.", "0", "2130706433", "0x7f.1", "my-laptop.local", "db.example", "192.168.1.20"]) {
      expect(mayBeDefaultDevDatabase(`postgres://expenses:expenses@${host}:5433/expenses`, {}), host).toBe(true);
    }
    expect(mayBeDefaultDevDatabase("postgres:///expenses?port=5433", { PGHOST: "db.example" })).toBe(true);
    for (const url of [
      "postgres://expenses:expenses@localhost:5433/expenses_demo", // dev:demo, demo:reset
      "postgres://expenses:expenses@127.0.0.1:5434/expenses", // the e2e database
      "postgres://expenses:expenses@db:5432/expenses", // the Docker image
    ]) {
      expect(mayBeDefaultDevDatabase(url, {}), url).toBe(false);
      expect(databaseUrlProblem(url, "development", {}), url).toBeNull();
    }
    expect(databaseUrlProblem("postgres://expenses:expenses@db:5432/expenses", "production", {})).toBeNull();
    expect(databaseUrlProblem("postgres://expenses:expenses@127.1:5433/expenses", "development", {})).toMatch(/^Refusing/);
  });

  it("REVIEW-6: a zip whose only file is a .json that is not a backup keeps the 5 MB limit", async () => {
    const notBackup = "[" + "0,".repeat(3 * 1024 * 1024) + "0]"; // 6 MB of JSON
    expect(notBackup.length).toBeGreaterThan(IMPORT_MAX_BYTES);
    expect(expandUploads([{ name: "x.zip", bytes: zipSync({ "x.json": strToU8(notBackup) }) }])).toEqual({
      ok: false,
      error: "The files in “x.zip” are larger than 5 MB in total once unpacked. Import them in smaller groups.",
    });
    // Decided from the first bytes of the entry, inflated alone: 60 MB of zeros (under the backup limit) are refused
    // from the declared size without being inflated.
    const zeros = zipSync({ "x.json": new Uint8Array(60 * 1024 * 1024) });
    expect(zipEntryHead(zeros, "x.json")).toEqual(new Uint8Array(256));
    expect(expandUploads([{ name: "x.zip", bytes: zeros }])).toMatchObject({ ok: false, error: expect.stringMatching(/larger than 5 MB/) });
    expect(zipEntryHead(zipSync({ "a.csv": strToU8("x"), "x.json": strToU8("[1]") }), "x.json")).toEqual(strToU8("[1]"));
    // Stored without compression too.
    expect(expandUploads([{ name: "x.zip", bytes: zipSync({ "x.json": strToU8(notBackup) }, { level: 0 }) }])).toMatchObject({ ok: false });

    // A real backup over 5 MB inside a zip still passes.
    const head = `{\n  "app": "expenses-tracker",\n  "version": 1,\n  "note": "`;
    const backup = head + "x".repeat(6 * 1024 * 1024) + `"}\n`;
    const expanded = expandUploads([{ name: "backup.zip", bytes: zipSync({ "expenses-tracker-backup.json": strToU8(backup) }) }]);
    expect(expanded).toMatchObject({ ok: true });
    if (expanded.ok) expect(expanded.files[0].text).toBe(backup);
  });
});
