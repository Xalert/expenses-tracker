import { archiveCategory } from "@/server/categories";
import { expect, holdScripts, hydrated, test } from "./support/fixtures";
import { categoryByName, seedRecurring, seedWallet } from "./support/seed";

const rentRow = { name: /^Housing \(repeats\) rent · Bank -€950\.00$/ };

test.describe("repeating entries", () => {
  test("a monthly expense from two months ago: caught up, marked, then paused and deleted on /recurring @phone", async ({
    signedIn: page,
    user,
  }) => {
    await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
    await page.goto("/transactions");
    await hydrated(page);

    await page.getByRole("link", { name: "Add transaction" }).click();
    const dialog = page.getByRole("dialog", { name: "Add transaction" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox", { name: "Amount" }).fill("950");
    await dialog.getByText("Housing", { exact: true }).click();
    // The 1st of the month two months ago.
    await dialog.getByRole("combobox", { name: "Choose another date" }).click();
    const picker = page.getByRole("dialog", { name: "Choose a date" });
    await picker.getByRole("button", { name: /^Previous month, / }).click();
    await picker.getByRole("button", { name: /^Previous month, / }).click();
    await picker.getByRole("gridcell").filter({ hasText: /^1$/ }).first().click();
    await expect(picker).toBeHidden();

    // Repeat takes one row until something other than Never is chosen.
    await expect(dialog.getByRole("textbox", { name: "Every" })).toHaveCount(0);
    await dialog.getByLabel("Repeat").selectOption("monthly");
    await expect(dialog.getByRole("textbox", { name: "Every" })).toHaveValue("1");
    await expect(dialog.getByText("saving also adds 2 more entries for the dates up to today")).toBeVisible();
    await dialog.getByRole("textbox", { name: "Note" }).fill("rent");
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog).toBeHidden();

    // This month's entry (the 1st) is in the list, with the marker; all three are there over all time.
    await expect(page.getByRole("button", rentRow)).toHaveCount(1);
    await page.goto("/transactions?month=all");
    await expect(page.getByRole("button", rentRow)).toHaveCount(3);

    // The open row links to the rule.
    await hydrated(page);
    await page.getByRole("button", rentRow).first().click();
    await page.getByRole("link", { name: "Repeating entry" }).click();
    await expect(page).toHaveURL(/\/recurring#rule-\d+$/);
    await expect(page.getByRole("heading", { name: "Repeating entries" })).toBeVisible();
    const rule = page.getByRole("listitem").filter({ hasText: "Every month on the 1st · Bank · rent" });
    await expect(rule).toContainText("Active");
    await expect(rule).toContainText("3 entries so far");

    await rule.getByRole("button", { name: /^Pause / }).click();
    await expect(rule).toContainText("Paused");
    await expect(rule.getByRole("button", { name: /^Resume / })).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await rule.getByRole("button", { name: /^Delete / }).click();
    await expect(page.getByText("No repeating entries yet")).toBeVisible();

    // Its entries stay, now without the marker.
    await page.goto("/transactions?month=all");
    await expect(page.getByRole("button", rentRow)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Housing rent · Bank -€950\.00$/ })).toHaveCount(3);
  });

  test("the Transactions header links to /recurring, whose New opens Add with Repeat preselected", async ({ signedIn: page, user }) => {
    await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 0 });
    await page.goto("/transactions");
    await hydrated(page);
    await page.getByRole("link", { name: "Repeating" }).click();
    await expect(page).toHaveURL(/\/recurring$/);
    await hydrated(page);
    await page.getByRole("link", { name: "New repeating entry" }).click();
    const dialog = page.getByRole("dialog", { name: "Add transaction" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Repeat")).toHaveValue("monthly");
  });

  test("FORM-26: the edit form names the currency and the unit chosen before the scripts have loaded", async ({ signedIn: page, user }) => {
    const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 0 });
    await seedWallet(user.id, { name: "Dollars", currency: "USD", initialBalanceMinor: 0 });
    const rent = { walletId: bank.id, kind: "expense" as const, category: "Housing", amountMinor: 95_000 };
    const { rule } = await seedRecurring(user.id, rent, { frequency: "monthly" });
    const release = await holdScripts(page);
    await page.goto(`/recurring/${rule.id}/edit`, { waitUntil: "commit" });
    await page.getByText("Dollars", { exact: true }).click();
    await page.getByLabel("Repeat").selectOption("weekly");
    await expect(page.getByText("EUR · from Bank")).toBeVisible();
    release();
    await expect(page.getByText("USD · from Dollars")).toBeVisible();
    await expect(page.locator("#interval-unit")).toHaveText("week");
  });
});

test("R3-6: a repeating entry refused for its category puts the focus on the category", async ({ signedIn: page, user }) => {
  const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  const { rule } = await seedRecurring(user.id, { walletId: cash.id, kind: "expense", category: "Food", amountMinor: 100 }, { frequency: "monthly" });
  await page.goto(`/recurring/${rule.id}/edit`);
  await hydrated(page);
  await page.getByText("Bills", { exact: true }).click();
  await archiveCategory(user.id, (await categoryByName(user.id, "Bills")).id); // in another tab
  await page.getByRole("button", { name: "Save changes" }).press("Enter");
  const category = page.getByRole("radiogroup", { name: "Category" });
  await expect(category).toHaveAttribute("aria-invalid", "true");
  await expect(category.locator(":focus")).toHaveCount(1);
});
