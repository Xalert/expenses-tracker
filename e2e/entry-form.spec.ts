import type { Locator, Page } from "@playwright/test";
import { expect, hydrated, test } from "./support/fixtures";
import { seedTransfer, seedWallet } from "./support/seed";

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

const amount = (form: Locator) => form.locator('input[name="amount"]');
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

test.describe("Manage categories and drafts", () => {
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
