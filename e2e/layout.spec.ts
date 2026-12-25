import type { Locator } from "@playwright/test";
import { createCategory } from "@/server/categories";
import { expect, expectNoHorizontalOverflow, hydrated, signInContext, test } from "./support/fixtures";
import { PASSWORD, seedEntry, seedGroup, seedRecurring, seedTransfer, seedWallet, todayISO } from "./support/seed";

// Every main page, with enough data to fill its cards, at 375px in both colour schemes: nothing scrolls sideways and
// nothing logs a console error (the fixture checks that after each test).
const PAGES = [
  "/",
  "/transactions",
  "/transactions/new",
  "/transactions/new?repeat=monthly",
  "/wallets",
  "/wallets/new",
  "/categories",
  "/reports",
  "/data",
  "/account",
  "/rates",
  "/recurring",
];

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} scheme`, () => {
    test.use({ colorScheme });

    test(`no horizontal overflow at 375px on the main pages @phone-only`, async ({ signedIn: page, user }) => {
      const work = await seedGroup(user.id, "A rather long group name for work");
      const bank = await seedWallet(user.id, { name: "Everyday bank account with a long name", currency: "EUR", initialBalanceMinor: 1_234_567 });
      const usd = await seedWallet(user.id, { name: "Dollars", currency: "USD", initialBalanceMinor: 20_000, groupId: work.id });
      const jpy = await seedWallet(user.id, { name: "Yen", currency: "JPY", initialBalanceMinor: 50_000 });
      await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Groceries", amountMinor: 123_456, note: "a fairly long note that should wrap or truncate rather than push the page wider" });
      await seedEntry(user.id, { walletId: bank.id, kind: "income", category: "Salary", amountMinor: 9_876_543 });
      await seedEntry(user.id, { walletId: jpy.id, kind: "expense", category: "Food", amountMinor: 1_200 });
      await seedTransfer(user.id, { fromWalletId: bank.id, toWalletId: usd.id, amountMinor: 10_000, receivedAmountMinor: 10_800 });
      const { rule } = await seedRecurring(
        user.id,
        { walletId: bank.id, kind: "expense", category: "Housing", amountMinor: 123_456, note: "a fairly long note for the rent of the flat" },
        { frequency: "weekly", interval: 2, endDate: "2099-12-31" },
      );
      const pages = [...PAGES, `/wallets/${bank.id}`, `/wallets/${bank.id}/edit`, `/recurring/${rule.id}/edit`];
      for (const path of pages) {
        await page.goto(path);
        await hydrated(page);
        await expect(page.locator("main")).toBeVisible();
        await expectNoHorizontalOverflow(page);
      }
      // Theme check: the body background follows the scheme.
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const [r, g, b] = bg.match(/\d+(\.\d+)?/g)!.map(Number);
      const light = (r + g + b) / 3 > 128;
      expect(light).toBe(colorScheme === "light");
    });
  });
}

test("PAGE-15: many currencies and a long name without spaces do not widen a page at 375px @phone-only", async ({ signedIn: page, user }) => {
  for (const currency of ["EUR", "USD", "GBP", "CHF", "RON", "PLN", "SEK"]) await seedWallet(user.id, { name: currency, currency });
  const long = await seedWallet(user.id, { name: "W".repeat(60), currency: "EUR" });
  for (const path of ["/categories", "/reports", `/wallets/${long.id}?reconcile=1`]) {
    await page.goto(path);
    await hydrated(page);
    await expectNoHorizontalOverflow(page);
  }
});

test("no horizontal overflow at 375px on the sign-in and register pages @phone-only", async ({ page }) => {
  for (const path of ["/login", "/register", "/login?deleted=1"]) {
    await page.goto(path);
    await hydrated(page);
    await expectNoHorizontalOverflow(page);
  }
});

test("PAGE-20: an open filter or calendar does not make the page wider than a phone @phone-only", async ({ signedIn: page, user }) => {
  // Chrome went on counting a panel where a transform had taken it from: the page could be dragged aside.
  const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 1_000 });
  await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 100, tags: ["trip"] });
  const open = async (button: Locator) => {
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
  };
  await page.goto("/transactions");
  await hydrated(page);
  for (const name of ["Wallet", "Type", "Category", "Tag", "Amount"]) await open(page.getByRole("button", { name, exact: true }));
  // A filter that is set makes its chip longer and moves the next ones along.
  await page.goto("/transactions?kind=expense");
  await hydrated(page);
  for (const name of ["Wallet", "Category", "Tag", "Amount"]) await open(page.getByRole("button", { name, exact: true }));
});

test("PAGE-21: very many categories in one month stay inside the split bar @phone-only", async ({ signedIn: page, user }) => {
  const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  for (let i = 1; i <= 50; i++) {
    await createCategory(user.id, { name: `Category ${i}`, kind: "expense" });
    await seedEntry(user.id, { walletId: cash.id, kind: "expense", category: `Category ${i}`, amountMinor: i === 1 ? 100_000 : 1_000 });
  }
  for (const path of ["/categories", `/reports?month=${todayISO().slice(0, 7)}`]) {
    await page.goto(path);
    await expectNoHorizontalOverflow(page);
  }
});

test("A11Y-1: every field has text of 16px or more on a touch screen @phone-only", async ({ signedIn: page, user }) => {
  // Safari on an iPhone zooms the page in on a focused field with smaller text, and leaves it zoomed.
  await seedGroup(user.id, "Business");
  const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 1_000 });
  const entry = await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 100 });
  const small: string[] = [];
  const measure = async () => {
    const found = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLInputElement>("input, select, textarea")]
        .filter((e) => !["hidden", "checkbox", "radio", "file"].includes(e.type) && parseFloat(getComputedStyle(e).fontSize) < 16)
        .map((e) => `${location.pathname}${location.search} ${e.tagName.toLowerCase()} ${e.name || e.id}`),
    );
    small.push(...found);
  };
  const pages = [...PAGES, "/transactions/new?kind=transfer", `/transactions/${entry.id}/edit`, `/wallets/${bank.id}/edit`];
  for (const path of pages) {
    await page.goto(path);
    await hydrated(page);
    await measure();
  }
  await page.goto("/transactions");
  await hydrated(page);
  await page.getByRole("button", { name: /^Amount/ }).click();
  await expect(page.locator("#list-amount-min")).toBeVisible();
  await measure();
  await page.context().clearCookies();
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    await expect(page.getByLabel("Password")).toBeVisible();
    await measure();
  }
  expect(small).toEqual([]);
});

test("A11Y-5: a refused form puts the focus on the field at fault, which reads its error out", async ({ signedIn: page, user }) => {
  await seedWallet(user.id, { name: "Bank", currency: "EUR" });
  await seedWallet(user.id, { name: "Dinar", currency: "KWD" });
  const refused = async (button: Locator, field: Locator, error: RegExp) => {
    await button.press("Enter");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription(error);
  };

  await page.goto("/account");
  await hydrated(page);
  const formWith = (name: string) => page.locator("form").filter({ has: page.getByRole("button", { name, exact: true }) });
  const password = formWith("Change password");
  await password.getByLabel("Current password").fill("not-my-password");
  await password.getByLabel("New password", { exact: true }).fill("another-password-1");
  await password.getByLabel("Confirm new password").fill("another-password-1");
  await refused(password.getByRole("button"), password.getByLabel("Current password"), /current password/i);
  const profile = page.locator("form").filter({ has: page.getByLabel("First name") });
  await profile.getByLabel("Email (optional)").fill("not an email");
  await refused(profile.getByRole("button"), profile.getByLabel("Email (optional)"), /email/i);
  const remove = formWith("Delete account");
  await remove.getByLabel(/^Type your user ID/).fill("someone-else");
  await remove.getByLabel("Current password").fill(PASSWORD);
  await refused(remove.getByRole("button"), remove.getByLabel(/^Type your user ID/), /user ID/i);

  await page.goto("/rates");
  await hydrated(page);
  const rate = page.getByRole("form", { name: "New rate for KWD" });
  await rate.getByLabel("1 KWD =").fill("three");
  await refused(rate.getByRole("button", { name: "Save rate" }), rate.getByLabel("1 KWD ="), /rate/i);

  await page.goto("/categories");
  await hydrated(page);
  await page.getByRole("region", { name: /^Expense · / }).getByRole("button", { name: /^Food\b/ }).click();
  const budget = page.getByLabel("Monthly budget for “Food”");
  await budget.fill("12.345");
  await refused(page.getByRole("button", { name: "Set budget" }), budget, /valid amount/i);
});

test("the main pages render without console errors at 1280px", async ({ signedIn: page, user }) => {
  const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 1_000 });
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 100 });
  for (const path of [...PAGES, `/wallets/${bank.id}`]) {
    await page.goto(path);
    await hydrated(page);
    await expect(page.locator("main")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});

test("R2-PAGE-8: the page for an address that does not exist has one main landmark, inside the app and outside it", async ({ browser, baseURL, context, user }) => {
  await signInContext(context, user.token, baseURL!);
  const signedOut = await browser.newContext({ baseURL });
  for (const [tab, paths] of [
    [await context.newPage(), ["/wallets/999999", "/nope"]],
    [await signedOut.newPage(), ["/nope"]],
  ] as const) {
    for (const path of paths) {
      await tab.goto(path);
      await expect(tab.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await expect.soft(tab.getByRole("main"), path).toHaveCount(1);
    }
  }
  await signedOut.close();
});
