import type { Locator, Page } from "@playwright/test";
import { createCategory } from "@/server/categories";
import { listTransactions, updateTransaction } from "@/server/transactions";
import { expect, hydrated, signInContext, test } from "./support/fixtures";
import { categoryByName, seedEntry, seedTransfer, seedUser, seedWallet, todayISO } from "./support/seed";

// The entry form while something else happens: a save still running, a draft waiting, a lost connection, the scripts
// not loaded yet. The plain flows are in entries.spec.ts.

/** Two EUR wallets and a USD one for `userId`. */
async function wallets(userId: number) {
  const bank = await seedWallet(userId, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
  const cash = await seedWallet(userId, { name: "Cash", currency: "EUR", initialBalanceMinor: 5_000 });
  const usd = await seedWallet(userId, { name: "Dollars", currency: "USD", initialBalanceMinor: 20_000 });
  return { bank, cash, usd };
}

const addDialog = (page: Page) => page.getByRole("dialog", { name: "Add transaction" });

async function openAddDialog(page: Page) {
  await hydrated(page);
  // N works outside text fields only.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("n");
  await expect(addDialog(page)).toBeVisible();
  return addDialog(page);
}

/** "Duplicate" in the row of the entry with `note`. */
async function openDuplicate(page: Page, note: string) {
  await hydrated(page);
  await page.getByRole("button", { name: new RegExp(note) }).click();
  await page.getByRole("link", { name: "Duplicate" }).click();
  await expect(addDialog(page)).toBeVisible();
  return addDialog(page);
}

const amount = (form: Locator) => form.locator('input[name="amount"]');
const note = (form: Locator) => form.getByRole("textbox", { name: "Note" });
/** A pill or a segment by its text. */
const pick = (form: Locator, text: string) => form.locator("label").filter({ hasText: new RegExp(`^${text}$`) }).click();

/** Holds every form post back until the returned function is called. */
async function holdPosts(page: Page): Promise<() => void> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST") await gate;
    await route.continue();
  });
  return () => release();
}

/** Counts the calls of `history.back()`: one too many also leaves the page behind the dialog. */
async function countBacks(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const counted = Object.assign(window, { backs: 0 });
    const back = history.back;
    history.back = function () {
      counted.backs++;
      back.call(this);
    };
  });
  return () => page.evaluate(() => (window as unknown as { backs: number }).backs);
}

/** The user's stored entries, newest first: [amount in minor units, note]. */
const stored = async (userId: number) =>
  (await listTransactions(userId)).items.sort((a, b) => b.id - a.id).map((t) => [t.amountMinor, t.note]);

test.describe("Keep open for another", () => {
  test("FORM-1: after a copy is saved, its amount and note are gone, and Add does not save it again", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "old lunch", tags: ["work"] });
    await page.goto("/transactions");
    const dialog = await openDuplicate(page, "old lunch");
    await expect(amount(dialog)).toHaveValue("12.34");
    await dialog.getByText("Keep open for another").click();
    await amount(dialog).press("Enter");
    await expect(dialog.getByRole("status")).toHaveText("Added €12.34 to Food");
    await expect(amount(dialog)).toHaveValue("");
    await expect(note(dialog)).toHaveValue("");
    await expect(dialog.getByRole("textbox", { name: "Tags" })).toHaveValue("work");
    // The other kinds' fields do not bring the copied values back either.
    await pick(dialog, "Transfer");
    await expect(amount(dialog)).toHaveValue("");
    await pick(dialog, "Expense");
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog.getByText("Enter an amount.")).toBeVisible();
    expect(await stored(user.id)).toHaveLength(2);
  });

  test("FORM-6: the next entry typed while the save runs stays, all of it", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await dialog.getByText("Keep open for another").click();
    await pick(dialog, "Food");
    await note(dialog).fill("first");
    await amount(dialog).fill("10");
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await expect(dialog.getByRole("button", { name: "Saving…" })).toBeVisible();
    // Straight on, without clearing the field: the next amount takes the place of the one being saved.
    await page.keyboard.type("125.50");
    await pick(dialog, "Groceries");
    await note(dialog).fill("second");
    release();
    await expect(dialog.getByRole("status")).toHaveText("Added €10.00 to Food");
    await expect(amount(dialog)).toHaveValue("125.50");
    await expect(note(dialog)).toHaveValue("second");
    await expect(note(dialog)).toBeFocused();
    // The same amount once more, while this one is being saved.
    const releaseSecond = await holdPosts(page);
    await note(dialog).press("Enter");
    await page.keyboard.type("125.50");
    // One save at a time, whatever the kind.
    await pick(dialog, "Transfer");
    await expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await pick(dialog, "Expense");
    await pick(dialog, "Groceries");
    releaseSecond();
    await expect(dialog.getByRole("status")).toHaveText("Added €125.50 to Groceries");
    await expect(amount(dialog)).toHaveValue("125.50");
    await expect(note(dialog)).toHaveValue("");
    await amount(dialog).press("Enter");
    await expect(amount(dialog)).toHaveValue("");
    await expect(amount(dialog)).toBeFocused();
    expect(await stored(user.id)).toEqual([[12_550, null], [12_550, "second"], [1_000, "first"]]);
  });

  test("FORM-18: a refused expense does not come back once a transfer has been saved", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await dialog.getByText("Keep open for another").click();
    await pick(dialog, "Food");
    await amount(dialog).fill("abc");
    await dialog.getByRole("textbox", { name: "Tags" }).fill("holiday");
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog.getByText("Enter a valid amount in EUR (up to 2 decimals).")).toBeVisible();
    await pick(dialog, "Transfer");
    await amount(dialog).fill("20");
    await dialog.getByRole("button", { name: "Add transfer" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Moved €20.00 from Bank to Cash");
    await pick(dialog, "Expense");
    await expect(amount(dialog)).toHaveValue("");
    await expect(dialog.getByRole("textbox", { name: "Tags" })).toHaveValue("");
    await expect(dialog.locator('[aria-invalid="true"]')).toHaveCount(0);
  });

  test("a refused save keeps every choice and what was typed", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions/new?kind=transfer");
    await hydrated(page);
    const main = page.locator("main");
    await main.getByLabel("From").selectOption({ label: "Cash (EUR)" });
    await main.getByLabel("To").selectOption({ label: "Dollars (USD)" });
    await amount(main).fill("15");
    await note(main).fill("kept");
    await main.getByRole("button", { name: "Add transfer" }).click();
    await expect(main.getByRole("textbox", { name: "Received" })).toBeFocused();
    await expect(main.getByLabel("From").locator("option:checked")).toHaveText("Cash (EUR)");
    await expect(main.getByLabel("To").locator("option:checked")).toHaveText("Dollars (USD)");
    await expect(amount(main)).toHaveValue("15");
    await expect(note(main)).toHaveValue("kept");
  });
});

test.describe("Manage categories and drafts", () => {
  test("FORM-5: Back goes to the page behind the dialog, and the draft is saved from a new one", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    let dialog = await openAddDialog(page);
    await amount(dialog).fill("42.50");
    await pick(dialog, "Food");
    await dialog.getByLabel("Repeat").selectOption("monthly");
    await dialog.getByLabel("Every").fill("2");
    await dialog.getByRole("link", { name: "Manage categories" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(dialog).toBeHidden();
    dialog = await openAddDialog(page);
    await expect(amount(dialog)).toHaveValue("42.50");
    await expect(dialog.getByRole("radio", { name: "Food" })).toBeChecked();
    await expect(dialog.getByLabel("Repeat")).toHaveValue("monthly");
    await expect(dialog.getByLabel("Every")).toHaveValue("2");
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(page.getByRole("button", { name: /Food .*Bank -€42\.50/ })).toBeVisible();
  });

  test("FORM-9: a draft is not shown to the next person who signs in in the same tab", async ({ signedIn: page, user, context, baseURL }) => {
    await wallets(user.id);
    await page.goto("/");
    const dialog = await openAddDialog(page);
    await amount(dialog).fill("250");
    await note(dialog).fill("a present for Bob");
    await dialog.getByRole("link", { name: "Manage categories" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();

    const bob = await seedUser();
    await wallets(bob.id);
    await context.clearCookies();
    await signInContext(context, bob.token, baseURL!);
    await page.goto("/");
    await openAddDialog(page);
    await expect(amount(dialog)).toHaveValue("");
    await expect(note(dialog)).toHaveValue("");
  });

  test("FORM-10: a draft gives way to a copy, and to newer values of the entry it was made on", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    const entry = await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "old lunch" });
    await page.goto("/transactions");
    let form = await openAddDialog(page);
    await amount(form).fill("777");
    await form.getByRole("link", { name: "Manage categories" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
    await page.goto("/transactions");
    form = await openDuplicate(page, "old lunch");
    await expect(amount(form)).toHaveValue("12.34");
    await expect(note(form)).toHaveValue("old lunch");

    await page.goto(`/transactions/${entry.id}/edit`);
    await hydrated(page);
    form = page.locator("main");
    await amount(form).fill("99");
    await form.getByRole("link", { name: "Manage categories" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
    // Meanwhile, on the phone.
    const { id: categoryId } = await categoryByName(user.id, "Food");
    await updateTransaction(user.id, entry.id, {
      kind: "expense",
      walletId: bank.id,
      categoryId,
      amountMinor: 1_500,
      date: todayISO(),
      note: "corrected",
    });
    await page.goto(`/transactions/${entry.id}/edit`);
    await hydrated(page);
    await expect(amount(form)).toHaveValue("15.00");
    await expect(note(form)).toHaveValue("corrected");
  });

  test("FORM-15: opening Manage categories in a new tab leaves no draft behind", async ({ signedIn: page, user, context }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    let dialog = await openAddDialog(page);
    await amount(dialog).fill("45");
    await pick(dialog, "Food");
    const tab = context.waitForEvent("page");
    await dialog.getByRole("link", { name: "Manage categories" }).click({ modifiers: ["ControlOrMeta"] });
    await (await tab).close();
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog).toBeHidden();
    dialog = await openAddDialog(page);
    await expect(amount(dialog)).toHaveValue("");
  });

  test("FORM-21: with a draft the focus is where opening the form puts it @phone", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "old lunch" });
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Transfer");
    await amount(dialog).fill("42");
    await pick(dialog, "Income");
    await dialog.getByRole("link", { name: "Manage categories" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
    await openAddDialog(page);
    await expect(amount(dialog)).toHaveValue("42");
    // On a phone the sheet itself, so that no keyboard covers it.
    const wide = (page.viewportSize()?.width ?? 0) >= 640;
    await expect(wide ? amount(dialog) : dialog).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The editor of a row: its first field.
    await page.goto("/transactions");
    const row = page.getByRole("button", { name: /old lunch/ });
    const editor = page.getByRole("region", { name: /^Edit Food/ });
    await hydrated(page);
    await row.click();
    await amount(editor).fill("13");
    await editor.getByRole("link", { name: "Manage categories" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
    await page.goBack();
    await row.click();
    await expect(amount(editor)).toHaveValue("13");
    await expect(editor.getByRole("radio", { name: "Expense" })).toBeFocused();
  });

  test("FORM-16: a category that is added after Escape does not take over the choice", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Food");
    const release = await holdPosts(page);
    await dialog.getByRole("button", { name: "+ New category" }).click();
    const name = dialog.getByLabel("New expense category name");
    await name.fill("Tpyo");
    await name.press("Enter");
    await expect(dialog.getByRole("button", { name: "Adding…" })).toBeVisible();
    await name.press("Escape");
    release();
    await expect(dialog.getByRole("radio", { name: "Tpyo" })).not.toBeChecked();
    await expect(dialog.getByRole("radio", { name: "Food" })).toBeChecked();
    await expect(dialog.getByRole("button", { name: "+ New category" })).toBeFocused();
  });
});

test.describe("no answer from the server", () => {
  // The browser logs the failed request itself.
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });

  test("FORM-7: the form says so and keeps what was typed (dialog, full page, open row, + New category)", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "old lunch" });
    const offline = (route: Parameters<Parameters<Page["route"]>[1]>[0]) =>
      route.request().method() === "POST" ? route.abort("connectionrefused") : route.continue();
    const lost = "No confirmation from the server: this may or may not have been saved. Check before you try again.";

    const save = async (form: Locator, button: string) => {
      await amount(form).fill("8.40");
      await note(form).fill("typed with care");
      await page.route("**/*", offline);
      await form.getByRole("button", { name: button, exact: true }).click();
      await expect(form.getByRole("alert")).toHaveText(lost);
      await expect(form.getByRole("alert")).toBeInViewport();
      await expect(amount(form)).toHaveValue("8.40");
      await expect(note(form)).toHaveValue("typed with care");
    };

    await page.goto("/transactions/new");
    await hydrated(page);
    await pick(page.locator("main"), "Food");
    await save(page.locator("main"), "Add expense");
    await page.unroute("**/*", offline);
    await page.getByRole("button", { name: "Add expense" }).click();
    await expect(page).toHaveURL(/\/transactions$/);
    await expect(page.getByRole("button", { name: /Food typed with care · Bank -€8\.40/ })).toBeVisible();

    await hydrated(page);
    await page.getByRole("button", { name: /old lunch/ }).click();
    await save(page.getByRole("region", { name: /^Edit Food/ }), "Save");
    // The focus is still in the row, so Escape closes it.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("region", { name: /^Edit Food/ })).toBeHidden();

    await page.unroute("**/*", offline);
    const dialog = await openAddDialog(page);
    await page.route("**/*", offline);
    await dialog.getByRole("button", { name: "+ New category" }).click();
    await dialog.getByLabel("New expense category name").fill("Books");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByText(lost)).toBeVisible();
    await dialog.getByLabel("New expense category name").press("Escape");
    await pick(dialog, "Food");
    await save(dialog, "Add expense");
  });

  test("FORM-7: after an update of the app the form asks for a reload, which keeps what was typed", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Food");
    await amount(dialog).fill("8.40");
    await note(dialog).fill("typed with care");
    // The id of an action the server does not have.
    await page.route("**/*", (route) =>
      route.request().method() === "POST"
        ? route.continue({ headers: { ...route.request().headers(), "next-action": `7f${"0".repeat(40)}` } })
        : route.continue(),
    );
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "The app has been updated since this page was opened, so nothing was saved. Reload the page and try again.",
    );
    await page.unroute("**/*");
    await page.reload();
    const main = page.locator("main");
    await expect(amount(main)).toHaveValue("8.40");
    await expect(note(main)).toHaveValue("typed with care");
    await page.getByRole("button", { name: "Add expense" }).click();
    await expect(page).toHaveURL(/\/transactions$/);
    expect(await stored(user.id)).toEqual([[840, "typed with care"]]);
  });
});

test("FORM-8: the full Add page has no Add button, and N does not empty its form @phone", async ({ signedIn: page, user }) => {
  await wallets(user.id);
  const add = page.getByRole("link", { name: "Add transaction" });
  await page.goto("/transactions");
  await expect(add).toBeVisible();
  await page.goto("/transactions/new");
  await hydrated(page);
  await amount(page.locator("main")).fill("42");
  await expect(add).toBeHidden();
  // The shortcut marks the key press it acts on as handled.
  const taken = await page.evaluate(
    () => !document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true })),
  );
  expect(taken).toBe(false);
  await expect(amount(page.locator("main"))).toHaveValue("42");
});

test("FORM-17: what is chosen and typed before the scripts have loaded counts", async ({ signedIn: page, user }) => {
  await wallets(user.id);
  await createCategory(user.id, { kind: "income", name: "Gifts" });
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**", async (route) => {
    if (route.request().resourceType() === "script") await gate;
    await route.continue();
  });
  await page.goto("/transactions/new", { waitUntil: "commit" });
  const main = page.locator("main");
  await pick(main, "Income");
  await pick(main, "Dollars");
  await amount(main).fill("12.50");
  await main.getByRole("textbox", { name: "Tags" }).fill("early");
  release();
  await expect(main.getByRole("button", { name: "Add income" })).toBeVisible();
  await expect(main.getByText("USD · from Dollars")).toBeVisible();
  await pick(main, "Gifts");
  await expect(amount(main)).toHaveValue("12.50");
  await expect(main.getByRole("textbox", { name: "Tags" })).toHaveValue("early");
  await main.getByRole("button", { name: "Add income" }).click();
  await expect(page.getByRole("button", { name: /Gifts Dollars Tags: early \+\$12\.50/ })).toBeVisible();
});

test.describe("the calendar and the dialog", () => {
  test("FORM-4: where the calendar does not fit, its month switch is in reach and the keyboard's day in view", async ({ signedIn: page, user }) => {
    const { bank, cash } = await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Transfer");
    const picker = page.getByRole("dialog", { name: "Choose a date" });
    await dialog.getByRole("combobox", { name: "Choose another date" }).click();
    await expect(picker).toHaveAttribute("data-placement", "above");
    for (const name of [/^Previous month, /, /, choose a month$/, /^Next month, /]) {
      await expect(picker.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    }
    await picker.getByRole("button", { name: /^Previous month, / }).click();
    await picker.getByRole("gridcell").filter({ hasText: /^1$/ }).first().click();
    await expect(dialog.getByRole("combobox", { name: /^Date: 1 / })).toBeVisible();

    // The 31st of August 2026 is in the sixth week, below the edge of a calendar cut like that.
    const transfer = await seedTransfer(user.id, { fromWalletId: bank.id, toWalletId: cash.id, amountMinor: 500, date: "2026-08-31" });
    await page.setViewportSize({ width: 1280, height: 460 });
    await page.goto(`/transactions/transfers/${transfer.id}/edit`);
    await hydrated(page);
    const trigger = page.getByRole("combobox", { name: /^Date: 31 Aug 2026/ });
    await trigger.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight + 40));
    await trigger.click();
    await expect(picker).toHaveAttribute("data-placement", "above");
    const focused = picker.getByRole("gridcell").and(page.locator(":focus"));
    await expect(focused).toHaveText("31");
    await expect(focused).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("PageUp");
    await page.keyboard.press("Home");
    await expect(focused).toBeInViewport({ ratio: 1 });
  });

  test("FORM-22: a click beside the open calendar closes only the calendar @phone", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await amount(dialog).fill("42");
    await dialog.getByRole("combobox", { name: "Choose another date" }).click();
    const picker = page.getByRole("dialog", { name: "Choose a date" });
    await expect(picker).toBeVisible();
    // The scrim, above the dialog.
    await page.mouse.click(100, 10);
    await expect(picker).toBeHidden();
    await expect(amount(dialog)).toHaveValue("42");
    await page.mouse.click(100, 10);
    await expect(dialog).toBeHidden();
  });

  test("FORM-23: a double click on Cancel or ✕ does not leave the page behind the dialog", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    const backs = await countBacks(page);
    await page.goto("/transactions");
    for (const [i, name] of ["Cancel", "Close"].entries()) {
      const dialog = await openAddDialog(page);
      await dialog.getByRole("button", { name }).dblclick();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(/\/transactions$/);
      expect(await backs()).toBe(i + 1);
    }
  });

  test("FORM-23: Escape while the dismissed sheet slides out does not leave the page behind it @phone-only", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    const backs = await countBacks(page);
    await page.clock.install();
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    const title = (await dialog.getByRole("heading", { name: "Add transaction" }).boundingBox())!;
    const height = (await dialog.boundingBox())!.height;
    await page.mouse.move(title.x + 20, title.y + 10);
    await page.mouse.down();
    await page.mouse.move(title.x + 20, title.y + height / 2, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.press("Escape");
    // The end of the slide, which closes too.
    await page.clock.fastForward(1000);
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/transactions$/);
    expect(await backs()).toBe(1);
  });
});
