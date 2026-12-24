import { deleteManualRate, listManualRates } from "@/server/manual-rates";
import { holdPosts } from "./support/entry-form";
import { expect, hydrated, listen, test } from "./support/fixtures";
import { seedEntry, seedManualRate, seedWallet } from "./support/seed";

test("a manual rate on /rates feeds the All in views of Overview, Transactions and Categories (no provider) @phone", async ({ signedIn: page, user }) => {
  const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
  const usd = await seedWallet(user.id, { name: "Dollars", currency: "USD", initialBalanceMinor: 20_000 });
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_000 });
  await seedEntry(user.id, { walletId: usd.id, kind: "expense", category: "Transport", amountMinor: 2_000 });

  // Without a rate the USD wallet is left out of the converted total.
  await page.goto("/?currency=EUR");
  const wallets = page.getByRole("region", { name: "Wallets" });
  await expect(wallets.getByText(/Not included: wallets in USD/)).toBeVisible();

  await page.goto("/rates");
  await hydrated(page);
  await expect(page.getByText(/EXCHANGE_RATES=false/)).toBeVisible();
  const form = page.getByRole("form", { name: "New rate for USD" });
  await form.getByLabel("1 USD =").fill("0,5");
  await form.getByRole("button", { name: "Save rate" }).click();
  await expect(page.getByText(/^Saved: from .*, 1 USD = 0\.5 EUR\.$/)).toBeVisible();

  // Overview, "All in EUR" (the default): the $180 balance counts as €90 in the total, the $20 expense as €10.
  await page.goto("/?currency=EUR");
  await expect(wallets.locator("p").filter({ hasText: /^Total in EUR/ })).toHaveText(/Total in EUR\s*≈ about €1,080\.00/);
  await expect(wallets.getByText(/Not included/)).toHaveCount(0);
  await expect(page.getByText("€20.00 spent so far")).toBeVisible();
  await page.getByRole("link", { name: "EUR only" }).click();
  await expect(page.getByText("€10.00 spent so far")).toBeVisible();

  await page.goto("/transactions?currency=EUR");
  await expect(page.getByRole("region", { name: "Spent per day · EUR" }).getByText(/^€20\.00 in /)).toBeVisible();

  await page.goto("/categories?currency=EUR");
  const split = page.getByRole("region", { name: "Spending split" });
  await expect(split.getByText(/^€20\.00 spent in /)).toBeVisible();
  await expect(split.getByRole("listitem").filter({ hasText: "Transport" })).toHaveText(/Transport\s*50%/);

  // Removing the rate takes USD out again.
  await page.goto("/rates");
  await hydrated(page);
  await page.getByRole("button", { name: /^Remove / }).click();
  await expect(page.getByText("No rate yet: wallets in USD are left out of the converted views.")).toBeVisible();
  await page.goto("/?currency=EUR");
  await expect(wallets.getByText(/Not included: wallets in USD/)).toBeVisible();
});

test("PAGE-13: removing a rate is confirmed, in place of the save before it", async ({ signedIn: page, user }) => {
  await seedWallet(user.id, { name: "Bank", currency: "EUR" });
  await seedWallet(user.id, { name: "Dollars", currency: "USD" });
  await page.goto("/rates");
  await hydrated(page);
  const form = page.getByRole("form", { name: "New rate for USD" });
  await form.getByLabel("1 USD =").fill("0.5");
  await form.getByRole("button", { name: "Save rate" }).click();
  await expect(page.getByText(/^Saved: from /)).toBeVisible();
  await page.getByRole("button", { name: /^Remove / }).click();
  await expect(page.getByText(/^Removed: from .*, 1 USD = 0\.5 EUR\.$/)).toBeVisible();
  await expect(page.getByText(/^Saved: from /)).toHaveCount(0);
});

test("R3-5: a rate refused after a while does not take the focus from another currency's field", async ({ signedIn: page, user }) => {
  for (const [name, currency] of [["K", "KWD"], ["B", "BHD"], ["E", "EUR"]]) await seedWallet(user.id, { name, currency });
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/rates", async (route) => {
    if (route.request().method() === "POST") await answered; // a slow connection
    await route.continue();
  });
  await page.goto("/rates");
  await hydrated(page);
  const [kwd, bhd] = [page.getByLabel("1 KWD ="), page.getByLabel("1 BHD =")];
  await kwd.fill("0"); // refused
  await kwd.press("Enter");
  await bhd.click();
  await page.keyboard.type("2.4");
  answer();
  await expect(kwd).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.type("537");
  await expect(bhd).toHaveValue("2.4537");
  await expect(kwd).toHaveValue("0");
});

test("R2-PAGE-5: every removed rate is said, also the second in a row, and so is a refused one", async ({ signedIn: page, user }) => {
  await seedWallet(user.id, { name: "Dinar", currency: "KWD" });
  for (const [month, rate] of [["09", "3.1"], ["10", "3.2"], ["11", "3.3"]]) {
    await seedManualRate(user.id, { currency: "KWD", base: "EUR", rate, effectiveDate: `2026-${month}-01` });
  }
  await page.goto("/rates");
  await hydrated(page);
  const said = await listen(page);
  const remove = (from: string) => page.getByRole("button", { name: `Remove from ${from}` });
  await remove("1 Sep 2026").click();
  await expect.poll(said).toEqual(["Removed: from 1 Sep 2026, 1 KWD = 3.1 EUR."]);
  await remove("1 Oct 2026").click();
  await expect.poll(async () => (await said()).slice(1)).toEqual(["Removed: from 1 Oct 2026, 1 KWD = 3.2 EUR."]);
  // Gone in another tab meanwhile.
  for (const r of await listManualRates(user.id)) await deleteManualRate(user.id, r.id);
  await remove("1 Nov 2026").click();
  await expect.poll(async () => (await said()).slice(2)).toEqual(["Rate not found."]);
});

test("R4-5: a removal that is refused after the page was left names its rate over the next one", async ({ signedIn: page, user }) => {
  await seedWallet(user.id, { name: "Dinar", currency: "KWD" });
  await seedManualRate(user.id, { currency: "KWD", base: "EUR", rate: "3.1", effectiveDate: "2026-09-01" });
  await page.goto("/rates");
  await hydrated(page);
  const release = await holdPosts(page);
  await page.getByRole("button", { name: "Remove from 1 Sep 2026" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
  for (const r of await listManualRates(user.id)) await deleteManualRate(user.id, r.id); // in another tab
  release();
  await expect(page).toHaveURL(/\/reports/);
  await expect(page.getByRole("alert").filter({ hasText: "rate" })).toHaveText(
    "The rate from 1 Sep 2026, 1 KWD = 3.1 EUR was not removed. Rate not found.",
  );
});
