import { formatMonth, shiftMonth } from "@/lib/dates";
import { expect, hydrated, listen, test } from "./support/fixtures";
import { currentMonth, seedEntry, seedWallet, todayISO } from "./support/seed";

async function threeEntries(userId: number) {
  const bank = await seedWallet(userId, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
  await seedEntry(userId, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 100, note: "first" });
  await seedEntry(userId, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 200, note: "second" });
  await seedEntry(userId, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 300, note: "third" });
  return bank;
}

const row = (name: RegExp) => ({ name });

test.describe("/transactions rows", () => {
  test("opening a row moves focus into its form; Escape returns it to the row", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    const second = page.getByRole("button", row(/^Food second/));
    await second.click();
    // The first field of the row's form: the checked Type radio.
    await expect(page.getByRole("radio", { name: "Expense" })).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Amount" })).toHaveValue("2.00");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("textbox", { name: "Amount" })).toHaveCount(0);
    await expect(second).toBeFocused();
  });

  test("after a Delete focus lands on the next row, and on the heading when the list is empty", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    page.on("dialog", (d) => d.accept());

    // Newest first: third, second, first. Delete the middle one: focus moves to the next row ("first").
    await page.getByRole("button", row(/^Food second/)).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("button", row(/^Food second/))).toHaveCount(0);
    await expect(page.getByRole("button", row(/^Food first/))).toBeFocused();

    // The last row: focus goes to the previous one.
    await page.getByRole("button", row(/^Food first/)).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("button", row(/^Food first/))).toHaveCount(0);
    await expect(page.getByRole("button", row(/^Food third/))).toBeFocused();

    // The only row: focus goes to the list heading.
    await page.getByRole("button", row(/^Food third/)).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("button", row(/^Food third/))).toHaveCount(0);
    const focused = page.locator(":focus");
    await expect(focused).toHaveCount(1);
    expect(await focused.evaluate((el) => el.tagName)).toMatch(/^H[1-3]$/);
  });

  test("a save that moves the entry to another month hands focus to a neighbour", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    await page.getByRole("button", row(/^Food second/)).click();
    await page.getByRole("combobox", { name: "Choose another date" }).click();
    const picker = page.getByRole("dialog", { name: "Choose a date" });
    await picker.getByRole("button", { name: /^Previous month, / }).click();
    await picker.getByRole("gridcell").filter({ hasText: /^1$/ }).first().click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", row(/^Food second/))).toHaveCount(0);
    await expect(page.getByRole("button", row(/^Food first/))).toBeFocused();
  });

  test("PAGE-18: a save that moves the entry to another day or month closes its row and says so", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    const move = async (name: RegExp, day: string, monthBefore: boolean) => {
      await page.getByRole("button", { name }).click();
      await page.getByRole("combobox", { name: "Choose another date" }).click();
      const picker = page.getByRole("dialog", { name: "Choose a date" });
      if (monthBefore) await picker.getByRole("button", { name: /^Previous month, / }).click();
      await picker.getByRole("gridcell").filter({ hasText: new RegExp(`^${day}$`) }).first().click();
      await page.getByRole("button", { name: "Save", exact: true }).click();
    };
    await move(/^Food second/, todayISO().endsWith("-10") ? "11" : "10", false);
    await expect(page.getByRole("status").filter({ hasText: /^Saved/ })).toHaveText("Saved €2.00 · Food");
    await expect(page.getByRole("textbox", { name: "Amount" })).toHaveCount(0);
    await move(/^Food third/, "10", true);
    await expect(page.locator("#expandable-row-announcer")).toHaveText(
      "Saved €3.00 · Food. It is no longer in this list. Focus is on the next entry.",
    );
  });

  test("PAGE-16: going to another month with the focus on a row does not say that the row's entry is gone", async ({ signedIn: page, user }) => {
    const bank = await threeEntries(user.id);
    const before = `${shiftMonth(currentMonth(), -1)}-15`;
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Bills", amountMinor: 400, date: before });
    // Everything the line for entries that left the list gets to say.
    await page.addInitScript(() => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver(() => {
        const text = document.getElementById("expandable-row-announcer")?.textContent;
        if (text && text !== said.at(-1)) said.push(text);
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto("/transactions");
    await hydrated(page);
    await page.getByRole("button", row(/^Food second/)).focus();
    await page.keyboard.press("[");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", row(/^Bills/)).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
      .toEqual(["Expense deleted. The list is empty."]);
  });

  test("R2-PAGE-4: deleting the only entry of the last page does not say that the list is empty, and keeps a focus", async ({ signedIn: page, user }) => {
    const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR" });
    for (let i = 0; i < 51; i++) {
      await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 100 + i, date: `${currentMonth()}-01` });
    }
    page.on("dialog", (d) => d.accept());
    await page.goto("/transactions?page=2");
    await hydrated(page);
    const said = await listen(page);
    await page.locator("[data-expandable-row]").click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("[data-expandable-row]")).toHaveCount(50);
    await expect.poll(said).toEqual(["Expense deleted. Focus is on the next entry."]);
    await expect(page.locator("[data-expandable-row]").first()).toBeFocused();
  });

  test("PAGE-10: options picked before the list has answered add up", async ({ signedIn: page, user }) => {
    const bank = await threeEntries(user.id);
    for (const category of ["Bills", "Groceries"]) {
      await seedEntry(user.id, { walletId: bank.id, kind: "expense", category, amountMinor: 400 });
    }
    await page.goto("/transactions");
    await hydrated(page);
    let answer = () => {};
    const picked = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/[?&]category=/, async (route) => {
      await picked;
      await route.continue();
    });
    await page.getByRole("button", { name: "Category", exact: true }).click();
    for (const name of ["Bills", "Food", "Groceries"]) await page.getByRole("option", { name }).click();
    // What was picked shows at once.
    await expect(page.getByRole("option", { selected: true })).toHaveCount(3);
    answer();
    await expect(page).toHaveURL(/[?&]category=\d+,\d+,\d+$/);
    await expect(page.getByText("5 match your filters")).toBeVisible();
  });

  test("PAGE-19: the month keys pressed before the list has answered add up", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    let answer = () => {};
    const pressed = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/[?&]month=/, async (route) => {
      await pressed;
      await route.continue();
    });
    for (let i = 0; i < 3; i++) await page.keyboard.press("[");
    await page.keyboard.press("]");
    const month = shiftMonth(currentMonth(), -2);
    // The filter row shows it at once.
    await expect(page.getByRole("button", { name: /^Month:/ })).toContainText(formatMonth(month));
    answer();
    await expect(page).toHaveURL(new RegExp(`[?&]month=${month}$`));
    await expect(page.getByText(`Nothing in ${formatMonth(month)}.`)).toBeVisible();
  });

  test("PAGE-6: after a search the box keeps the focus and what is typed on; Clear and Back rewrite it", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    const search = page.getByRole("searchbox", { name: "Search notes" });
    await search.fill("second");
    await search.press("Enter");
    await expect(page).toHaveURL(/\?q=second$/);
    await expect(search).toBeFocused();
    // N opens the Add dialog and T goes to this month anywhere else on the page.
    await page.keyboard.type(" note");
    await expect(search).toHaveValue("second note");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("link", { name: "Clear" }).click();
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(search).toHaveValue("");
    await page.goBack();
    await expect(page).toHaveURL(/\?q=second$/);
    await expect(search).toHaveValue("second");
  });

  test("an empty search keeps the URL clean; a search adds q", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    await page.goto("/transactions");
    await hydrated(page);
    const search = page.getByRole("searchbox", { name: "Search notes" });
    await search.fill("SECOND");
    await search.press("Enter");
    await expect(page).toHaveURL(/\/transactions\?q=SECOND$/);
    await expect(page.getByRole("button", row(/^Food/))).toHaveCount(1);
    await search.fill("   ");
    await search.press("Enter");
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(page.getByRole("button", row(/^Food/))).toHaveCount(3);
    // A URL with empty fields (what a no-JS form sends) redirects to the clean one.
    await page.goto("/transactions?q=&wallet=&kind=");
    await expect(page).toHaveURL(/\/transactions$/);
  });
});

test.describe("/transactions without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the noscript filter form filters by type and the popover chips are hidden", async ({ signedIn: page, user }) => {
    await threeEntries(user.id);
    const bank = await seedWallet(user.id, { name: "Spare", currency: "EUR" });
    await seedEntry(user.id, { walletId: bank.id, kind: "income", category: "Salary", amountMinor: 5000, note: "pay" });
    await page.goto("/transactions");
    const filters = page.getByRole("form", { name: "Filters" });
    await expect(filters).toBeVisible();
    // The JS chips ("Wallet", "Type", "Category" buttons) are hidden by the <style> inside <noscript>.
    await expect(page.getByRole("button", { name: "Type", exact: true })).toBeHidden();
    await filters.getByLabel("Type").selectOption({ label: "Income" });
    await filters.getByRole("button").click();
    // Empty selects ("All wallets") are dropped by the redirect.
    await expect(page).toHaveURL(/\/transactions\?kind=income$/);
    await expect(page.getByText("pay")).toBeVisible();
    await expect(page.getByText("second")).toHaveCount(0);
    // A search submitted without JS leaves `q=` out once empty.
    await page.getByRole("searchbox", { name: "Search notes" }).fill("");
    await page.getByRole("searchbox", { name: "Search notes" }).press("Enter");
    await expect(page).toHaveURL(/\/transactions\?kind=income$/);
  });
});

test("the phone's Pick a day calendar lists one day @phone-only", async ({ signedIn: page, user }) => {
  await threeEntries(user.id);
  await page.goto("/transactions");
  await page.getByText("Pick a day").click();
  const days = page.getByRole("table", { name: /^Days of / });
  await expect(days).toBeVisible();
  const box = (await days.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  // Every day link is a 44px target.
  const first = days.getByRole("link").first();
  const target = (await first.boundingBox())!;
  expect(target.height).toBeGreaterThanOrEqual(44);
  // The account's today, not this process's: the two differ around midnight.
  const label = new Date(todayISO()).toLocaleString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  await days.getByRole("link", { name: new RegExp(`^${label}:`) }).click();
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  await expect(page.getByRole("button", row(/^Food/))).toHaveCount(3);
});
