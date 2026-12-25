import type { Locator, Page } from "@playwright/test";
import { addDays } from "@/lib/dates";
import { createCategory } from "@/server/categories";
import { deleteTransaction, listTransactions } from "@/server/transactions";
import {
  addDialog,
  amount,
  editor,
  holdAnswers,
  holdPosts,
  note,
  openAddDialog,
  openDuplicate,
  pick,
  stored,
  wallets,
} from "./support/entry-form";
import { expect, holdScripts, hydrated, outdatePage, test } from "./support/fixtures";
import { seedEntry, seedTransfer, todayISO } from "./support/seed";

// The entry form when an answer comes late: the user has gone on to the next entry, another kind, another row or
// another page by then. Also what a form kept for another day or another page makes of it.

const received = (form: Locator) => form.locator('input[name="receivedAmount"]');
const tags = (form: Locator) => form.getByRole("textbox", { name: "Tags" });
const keepOpen = (dialog: Locator) => dialog.getByText("Keep open for another").click();
const alert = (form: Locator) => form.getByRole("alert");
const dismiss = (where: Page | Locator) => where.getByRole("button", { name: "Dismiss" });

/** The server gets the post and saves; its answer is lost on the way (a dropped connection, a proxy that gave up). */
async function loseAnswers(page: Page) {
  await page.route("**/*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    await route.abort("connectionreset");
  });
}

test.describe("the next entry is being typed", () => {
  // The browser logs the refused connection itself.
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });

  test("R2-FORM-1: a refusal is said, also when the other kind's fields are shown by then", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await amount(dialog).fill("12.34"); // no category: refused
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await pick(dialog, "Transfer");
    await amount(dialog).fill("20");
    release();
    await expect(alert(dialog)).toHaveText("The expense of 12.34 was not saved. Choose a category.");
    await expect(amount(dialog)).toBeFocused();
    // It is about the entry before, and stands until the user has seen it: the next one being saved does not store that one.
    await amount(dialog).press("Enter");
    await expect(dialog.getByRole("status")).toHaveText("Moved €20.00 from Bank to Cash");
    await expect(alert(dialog)).toHaveText("The expense of 12.34 was not saved. Choose a category.");
    await dismiss(dialog).click();
    await expect(alert(dialog)).toHaveCount(0);
    await expect(amount(dialog)).toBeFocused();
  });

  test("R4-2: that an entry was not saved is in view where the next one is typed, until it is dismissed @phone", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    await amount(dialog).fill("12.34");
    const release = await holdPosts(page, (route) => route.abort("connectionreset")); // it never reaches the server
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await page.keyboard.type("50");
    await note(dialog).click();
    await page.keyboard.type("bus");
    release();
    await expect(alert(dialog)).toContainText("The expense of 12.34 may or may not have been saved");
    await expect(alert(dialog)).toBeInViewport({ ratio: 1 });
    await page.unroute("**/*");
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Added €50.00 to Food");
    await expect(alert(dialog)).toBeInViewport({ ratio: 1 });
    // With the keyboard: the button goes, and the focus stays in the form.
    await dismiss(dialog).press("Enter");
    await expect(alert(dialog)).toHaveCount(0);
    await expect(amount(dialog)).toBeFocused();
    expect(await stored(user.id)).toEqual([[5_000, "bus"]]);
  });

  test("R4-13: what is wrong with a refused amount is not said of the next one, nor while that is saved", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    await amount(dialog).fill("12.345");
    let release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await page.keyboard.type("50");
    release();
    await expect(alert(dialog)).toHaveText("The expense of 12.345 was not saved. Enter a valid amount in EUR (up to 2 decimals).");
    await expect(amount(dialog)).not.toHaveAttribute("aria-invalid", "true");
    await page.unroute("**/*");
    release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await expect(dialog.getByRole("button", { name: "Saving…" })).toBeVisible();
    await expect(amount(dialog)).not.toHaveAttribute("aria-invalid", "true");
    release();
    await expect(dialog.getByRole("status")).toHaveText("Added €50.00 to Food");
  });

  test("R4-10: a save is confirmed, also when the kind has been switched meanwhile", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    await amount(dialog).fill("12.34");
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await pick(dialog, "Transfer");
    release();
    await expect(dialog.getByRole("status")).toHaveText("Added €12.34 to Food");
    expect(await stored(user.id)).toEqual([[1_234, null]]);
  });

  test("R4-4: an entry refused while its dialog closes is named over the page, until it is dismissed @phone", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await amount(dialog).fill("12.34"); // no category: refused
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await page.keyboard.press("Escape");
    release();
    await expect(dialog).toBeHidden();
    const said = alert(page.locator("body")).filter({ hasText: "was not saved" });
    await expect(said).toHaveText("The expense of 12.34 was not saved. Choose a category.");
    await expect(said).toBeInViewport({ ratio: 1 });
    await page.getByRole("link", { name: "Wallets", exact: true }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Wallets" })).toBeVisible();
    await expect(said).toBeInViewport({ ratio: 1 });
    await dismiss(page).click();
    await expect(said).toHaveCount(0);
  });

  test("R2-FORM-1: a missing answer is said, also when the other kind's fields are shown by then", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    await amount(dialog).fill("12.34");
    const release = await holdPosts(page, (route) => route.abort("connectionrefused"));
    await amount(dialog).press("Enter");
    await pick(dialog, "Transfer");
    release();
    await expect(alert(dialog)).toHaveText(
      "The expense of 12.34 may or may not have been saved: there was no confirmation from the server. Check before you try again.",
    );
  });

  test("R2-FORM-3: an entry that is refused while the next one is typed is named", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Transfer");
    await dialog.getByLabel("To", { exact: true }).selectOption({ label: "Dollars (USD)" });
    await amount(dialog).fill("100");
    await received(dialog).fill("110.505"); // refused: three decimals
    const release = await holdPosts(page);
    await received(dialog).press("Enter");
    await page.keyboard.type("50"); // the next one, in the amount that "Keep open" has selected
    release();
    // Otherwise the 100 is gone, and correcting the amount the message is about stores €50.00 → $110.50.
    await expect(alert(dialog)).toHaveText("The transfer of 100 was not saved. Enter a valid amount in USD (up to 2 decimals).");
    await expect(amount(dialog)).toHaveValue("50");
  });

  test("R2-FORM-3: a refusal does not take the focus from the amount being typed", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await amount(dialog).fill("10"); // no category: refused
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await page.keyboard.type("12");
    release();
    await expect(alert(dialog)).toHaveText("The expense of 10 was not saved. Choose a category.");
    await page.keyboard.type("5.50");
    await expect(amount(dialog)).toHaveValue("125.50");
  });

  test("R2-FORM-6: a new category that is added late does not replace the pill chosen since", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    const release = await holdPosts(page);
    await dialog.getByRole("button", { name: "+ New category" }).click();
    await dialog.getByLabel("New expense category name").fill("Books");
    await page.keyboard.press("Enter");
    await pick(dialog, "Food");
    await note(dialog).fill("two no");
    release();
    await expect(dialog.getByRole("radio", { name: "Books" })).toBeVisible();
    await expect.soft(dialog.getByRole("radio", { name: "Food" })).toBeChecked();
    await page.keyboard.type("vels");
    await expect(note(dialog)).toHaveValue("two novels");
  });

  test("R2-FORM-6: a new category that is refused late does not take the focus from the note", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    const release = await holdPosts(page);
    await dialog.getByRole("button", { name: "+ New category" }).click();
    await dialog.getByLabel("New expense category name").fill("food"); // taken
    await page.keyboard.press("Enter");
    await note(dialog).fill("two no");
    release();
    await expect(dialog.getByText(/already have/)).toBeVisible();
    await page.keyboard.type("vels");
    await expect(note(dialog)).toHaveValue("two novels");
  });

  test("R2-FORM-12: an answer closes no calendar and takes no focus from the pills", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    await amount(dialog).fill("10");
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await dialog.getByRole("combobox", { name: "Choose another date" }).click();
    const calendar = page.getByRole("dialog", { name: "Choose a date" });
    await expect(calendar).toBeVisible();
    release();
    await expect(dialog.getByRole("status")).toHaveText("Added €10.00 to Food");
    await expect(calendar).toBeVisible();
  });

  test("R2-FORM-15: a second save with the same words is said again", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    await dialog.getByRole("status").evaluate((el) => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver(() => said.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
    });
    for (const n of [1, 2]) {
      await amount(dialog).fill("3");
      await amount(dialog).press("Enter");
      await expect(amount(dialog)).toHaveValue("");
      await expect.poll(async () => (await stored(user.id)).length).toBe(n);
    }
    const added = "Added €3.00 to Food";
    await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([added, "", added]);
  });

  test("R2-FORM-17: with the copied entry deleted meanwhile, the next one is still being typed", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    const { id } = await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch" });
    await page.goto("/transactions");
    const dialog = await openDuplicate(page, "lunch");
    await keepOpen(dialog);
    await deleteTransaction(user.id, id); // in another tab
    const release = await holdPosts(page);
    await amount(dialog).press("Enter");
    await page.keyboard.type("7");
    release();
    await expect(dialog.getByRole("status")).toHaveText("Added €12.34 to Food");
    await page.keyboard.type(".50");
    await expect(amount(dialog)).toHaveValue("7.50");
    await expect(dialog.getByRole("checkbox", { name: "Keep open for another" })).toBeChecked();
  });

  test("R2-FORM-18: the rhythm of a repeating entry is not brought back for the next one", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await keepOpen(dialog);
    await pick(dialog, "Food");
    const repeat = dialog.getByLabel("Repeat");
    await repeat.selectOption("monthly");
    await dialog.getByLabel("Every").fill("3");
    await amount(dialog).fill("9");
    await amount(dialog).press("Enter");
    await expect(dialog.getByRole("status")).toContainText("Added €9.00 to Food, repeating every 3 months");
    await expect(repeat).toHaveValue("never");
    await repeat.selectOption("monthly");
    await expect(dialog.getByLabel("Every")).toHaveValue("1");
  });
});

test.describe("rows of a list", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });

  /** Two entries, "first" and "second", and the first one's amount being saved as 20 while the posts are held. */
  async function savingTheFirst(page: Page, userId: number, newAmount = "20") {
    const { bank } = await wallets(userId);
    for (const n of ["first", "second"]) {
      await seedEntry(userId, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: n });
    }
    await page.goto("/transactions");
    await hydrated(page);
    const row = (n: string) => page.getByRole("button", { name: new RegExp(n) }).first();
    await row("first").click();
    await amount(editor(page)).fill(newAmount);
    const release = await holdPosts(page);
    await editor(page).getByRole("button", { name: "Save" }).click();
    return { row, release };
  }

  test("R2-FORM-4: the answer to one row's save leaves the row opened since alone", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    await row("second").click();
    await amount(editor(page)).selectText();
    await page.keyboard.type("9");
    release();
    await expect(row("first")).toContainText("€20.00");
    await expect(page.getByRole("status").filter({ hasText: "Saved €20.00 · Food" })).toHaveCount(1);
    await page.keyboard.type("9.50");
    await expect(amount(editor(page))).toHaveValue("99.50");
  });

  test("R2-FORM-4: the answer to a row's save does not close the same row opened again since", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await row("first").click();
    await amount(editor(page)).fill("33");
    release();
    await expect(row("first")).toContainText("€20.00");
    await expect(amount(editor(page))).toHaveValue("33");
  });

  test("R2-FORM-4: the answer to a row's save takes no focus from the search being typed", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    const search = page.getByRole("searchbox", { name: "Search notes" });
    await search.click();
    await page.keyboard.type("sec");
    release();
    await expect(editor(page)).toHaveCount(0);
    await page.keyboard.type("ond");
    await expect(search).toHaveValue("second");
    await expect(row("first")).toContainText("€20.00");
  });

  test("R4-1: a row opened again while its save runs does not put the old amount back", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await row("first").click();
    release();
    await expect(row("first")).toContainText("€20.00");
    await expect(amount(editor(page))).toHaveValue("20.00");
    await note(editor(page)).fill("first, corrected");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(row("first, corrected")).toBeVisible();
    expect(await stored(user.id)).toContainEqual([2_000, "first, corrected"]);
  });

  test("R4-1: nor any other field of it; what has been typed since stays", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch", tags: ["old"] });
    await page.goto("/transactions");
    await hydrated(page);
    const row = page.getByRole("button", { name: /lunch/ });
    await row.click();
    await pick(editor(page), "Bills");
    await pick(editor(page), "Cash");
    await tags(editor(page)).fill("work");
    const release = await holdPosts(page);
    await editor(page).getByRole("button", { name: "Save" }).click();
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await row.click();
    await expect(editor(page).getByRole("radio", { name: "Food" })).toBeChecked();
    await note(editor(page)).fill("lunch with Bob");
    release();
    await expect(row).toContainText("Bills");
    await expect(editor(page).getByRole("radio", { name: "Bills" })).toBeChecked();
    await expect(editor(page).getByRole("radio", { name: "Cash" })).toBeChecked();
    await expect(tags(editor(page))).toHaveValue("work");
    await expect(note(editor(page))).toHaveValue("lunch with Bob");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: /lunch with Bob/ })).toBeVisible();
    const [entry] = (await listTransactions(user.id)).items;
    expect([entry.categoryName, entry.walletName, entry.tags, entry.note]).toEqual(["Bills", "Cash", ["work"], "lunch with Bob"]);
    // A pill that the form has set answers to a click like any other.
    await page.getByRole("button", { name: /lunch with Bob/ }).click();
    await pick(editor(page), "Food");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await listTransactions(user.id)).items[0].categoryName).toBe("Food");
  });

  test("R4-1: nor the sides and the amounts of a transfer", async ({ signedIn: page, user }) => {
    const { bank, cash, usd } = await wallets(user.id);
    await seedTransfer(user.id, { fromWalletId: bank.id, toWalletId: cash.id, amountMinor: 500, note: "savings" });
    await page.goto("/transactions");
    await hydrated(page);
    const row = page.getByRole("button", { name: /savings/ }).first();
    await row.click();
    const from = editor(page).getByLabel("From", { exact: true });
    const to = editor(page).getByLabel("To", { exact: true });
    await from.selectOption(String(cash.id));
    await to.selectOption(String(usd.id));
    await amount(editor(page)).fill("30");
    await received(editor(page)).fill("33");
    const release = await holdPosts(page);
    await editor(page).getByRole("button", { name: "Save" }).click();
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await row.click();
    await expect(amount(editor(page))).toHaveValue("5.00");
    release();
    await expect(amount(editor(page))).toHaveValue("30.00");
    await expect(received(editor(page))).toHaveValue("33.00");
    await expect(from).toHaveValue(String(cash.id));
    await expect(to).toHaveValue(String(usd.id));
  });

  test("R4-15: what is typed in a row while it is being saved stays, and so does the row", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    await note(editor(page)).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("lun");
    release();
    await expect(row("first")).toContainText("€20.00");
    await expect(page.getByRole("status").filter({ hasText: "Saved €20.00 · Food" })).toHaveCount(1);
    // On the closed row's button the "n" would open the Add dialog.
    await page.keyboard.type("ch now");
    await expect(note(editor(page))).toHaveValue("lunch now");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(editor(page)).toHaveCount(0);
    expect(await stored(user.id)).toContainEqual([2_000, "lunch now"]);
  });

  test("R4-15: so does a day chosen while it is being saved", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    await editor(page).getByRole("button", { name: "Yesterday" }).click();
    release();
    await expect(row("first")).toContainText("€20.00");
    await expect(editor(page).getByRole("button", { name: "Yesterday" })).toHaveAttribute("aria-pressed", "true");
  });

  test("R4-2: a refused save is said in view of the user who has gone on to the note of its row @phone", async ({ signedIn: page, user }) => {
    const { release } = await savingTheFirst(page, user.id, "20.005");
    await note(editor(page)).click();
    await page.keyboard.type("!");
    release();
    const said = alert(editor(page)).filter({ hasText: "The expense of 20.005 was not saved." });
    await expect(said).toBeInViewport({ ratio: 1 });
    await expect(note(editor(page))).toBeFocused();
  });

  test("R4-4: a refused save is said when the month has been changed meanwhile", async ({ signedIn: page, user }) => {
    const { release } = await savingTheFirst(page, user.id, "20.005");
    await page.getByRole("link", { name: /^Previous month/ }).first().click();
    release();
    await expect(page).toHaveURL(/month=/);
    await expect(alert(page.locator("body")).filter({ hasText: "was not saved" })).toHaveText(
      "The expense of 20.005 was not saved. Enter a valid amount in EUR (up to 2 decimals).",
    );
  });

  test("R4-6: a refused save takes no focus from the search being typed", async ({ signedIn: page, user }) => {
    const { release } = await savingTheFirst(page, user.id, "20.005");
    const search = page.getByRole("searchbox", { name: "Search notes" });
    await search.click();
    await page.keyboard.type("sec");
    release();
    await expect(editor(page).getByText("Enter a valid amount in EUR (up to 2 decimals).").first()).toBeVisible();
    await page.keyboard.type("ond");
    await expect(search).toHaveValue("second");
  });

  test("R4-7: a refusal is over once the corrected entry is saved", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id, "20.005");
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await row("first").click();
    release();
    const said = page.locator("main").getByRole("alert");
    await expect(said).toHaveText("The expense of 20.005 was not saved. Enter a valid amount in EUR (up to 2 decimals).");
    await amount(editor(page)).fill("20.50");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(row("first")).toContainText("€20.50");
    await expect(editor(page)).toHaveCount(0);
    await expect(said).toHaveCount(0);
  });

  test("R4-11: two rows saved with the same words are both read out", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id);
    const saved = "Saved €20.00 · Food";
    const status = page.getByRole("status").filter({ hasText: saved });
    await page.evaluate((words) => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      new MutationObserver((records) => {
        for (const { target } of records) {
          const region = (target instanceof Element ? target : target.parentElement)?.closest('[role="status"]');
          if (region?.textContent === words) heard.push(words);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }, saved);
    const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.length);
    release();
    await expect(status).toHaveCount(1);
    expect(await heard()).toBe(1);
    await row("second").click();
    await amount(editor(page)).fill("20");
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(row("second")).toContainText("€20.00");
    await expect.poll(heard).toBe(2);
  });

  test("R2-FORM-1: a refused save is said under its row when another row has been opened since", async ({ signedIn: page, user }) => {
    const { row, release } = await savingTheFirst(page, user.id, "20.005");
    await row("second").click();
    release();
    const said = page.locator("main").getByRole("alert");
    await expect(said).toHaveText("The expense of 20.005 was not saved. Enter a valid amount in EUR (up to 2 decimals).");
    await row("first").click();
    await expect(said).toHaveCount(0);
    await expect(amount(editor(page))).toHaveValue("12.34");
  });
});

test.describe("no answer came", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });

  test("R2-FORM-2: whoever checks then sees what was saved (dialog)", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Food");
    await note(dialog).fill("lunch");
    await amount(dialog).fill("12.34");
    await loseAnswers(page);
    await amount(dialog).press("Enter");
    await expect(alert(dialog)).toContainText("Check before you try again.");
    await page.unroute("**/*");
    expect(await stored(user.id)).toEqual([[1_234, "lunch"]]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: /lunch/ })).toBeVisible();
  });

  test("R2-FORM-2: whoever checks then sees what was saved (open row)", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch" });
    await page.goto("/transactions");
    await hydrated(page);
    await page.getByRole("button", { name: /lunch/ }).click();
    await amount(editor(page)).fill("20");
    await loseAnswers(page);
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect(alert(editor(page))).toContainText("Check before you try again.");
    await page.unroute("**/*");
    await editor(page).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: /lunch/ })).toContainText("€20.00");
  });

  test("R4-4: whoever has closed the dialog while the save ran sees what was saved, and that no answer came", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Food");
    await note(dialog).fill("lunch");
    await amount(dialog).fill("12.34");
    const answers = await holdAnswers(page);
    await amount(dialog).press("Enter");
    await answers.received();
    await page.keyboard.press("Escape");
    answers.lose();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: /lunch/ })).toBeVisible({ timeout: 8_000 });
    await expect(alert(page.locator("body")).filter({ hasText: "may or may not" })).toContainText("The expense of 12.34");
  });

  test("R4-12: a new category that was saved can be chosen", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await amount(dialog).fill("12.34");
    await dialog.getByRole("button", { name: "+ New category" }).click();
    await dialog.getByLabel("New expense category name").fill("Books");
    await loseAnswers(page);
    await page.keyboard.press("Enter");
    await expect(dialog.getByText(/Check before you try again/)).toBeVisible();
    await page.unroute("**/*");
    await expect(dialog.getByRole("radio", { name: "Books" })).toHaveCount(1, { timeout: 8_000 });
    await expect(amount(dialog)).toHaveValue("12.34");
  });

  test("R2-FORM-2: without a connection the page stays, and shows what was saved once it is back", async ({ signedIn: page, context, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await pick(dialog, "Food");
    await note(dialog).fill("lunch");
    await amount(dialog).fill("12.34");
    await loseAnswers(page);
    await amount(dialog).press("Enter");
    await expect(alert(dialog)).toBeVisible();
    await context.setOffline(true);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Transactions" })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByRole("button", { name: /lunch/ })).toBeVisible({ timeout: 8_000 });
  });
});

test.describe("Manage categories and drafts", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource|UnrecognizedActionError|was not found on the server/] });
  const manage = (form: Locator) => form.getByRole("link", { name: "Manage categories" }).click();

  test("R2-FORM-7: “Reload the page” brings what was typed back, also from + New category", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await amount(dialog).fill("8.40");
    await outdatePage(page);
    await dialog.getByRole("button", { name: "+ New category" }).click();
    await dialog.getByLabel("New expense category name").fill("Books");
    await page.keyboard.press("Enter");
    await expect(dialog.getByText(/Reload the page and try again/)).toBeVisible();
    await page.unroute("**/*");
    await page.reload();
    await expect(amount(page.locator("main"))).toHaveValue("8.40");
  });

  test("R2-FORM-7: “Reload the page” brings what was typed back, also when a transfer is edited", async ({ signedIn: page, user }) => {
    const { bank, cash } = await wallets(user.id);
    const t = await seedTransfer(user.id, { fromWalletId: bank.id, toWalletId: cash.id, amountMinor: 500, note: "old" });
    await page.goto(`/transactions/transfers/${t.id}/edit`);
    await hydrated(page);
    const main = page.locator("main");
    await amount(main).fill("8.40");
    await outdatePage(page);
    await main.getByRole("button", { name: "Save changes" }).click();
    await expect(main.getByText(/Reload the page and try again/)).toBeVisible();
    await page.unroute("**/*");
    await page.reload();
    await expect(amount(main)).toHaveValue("8.40");
  });

  test("R2-FORM-8: “Income” of a wallet opens an income of that wallet, and the draft waits for N", async ({ signedIn: page, user }) => {
    const { usd } = await wallets(user.id);
    await page.goto("/transactions");
    let dialog = await openAddDialog(page);
    await pick(dialog, "Food");
    await amount(dialog).fill("12");
    await manage(dialog);
    await page.waitForURL(/\/categories$/);
    await page.goto(`/wallets/${usd.id}`);
    await hydrated(page);
    await page.getByRole("link", { name: "Income", exact: true }).click();
    dialog = addDialog(page);
    await expect(dialog).toBeVisible();
    await expect.soft(dialog.getByRole("radio", { name: "Dollars" })).toBeChecked();
    await expect.soft(dialog.getByRole("radio", { name: "Income", exact: true })).toBeChecked();
    await expect(amount(dialog)).toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    dialog = await openAddDialog(page);
    await expect(amount(dialog)).toHaveValue("12");
    await expect(dialog.getByRole("radio", { name: "Bank" })).toBeChecked();
  });

  test("R2-FORM-8: a draft made in the “Income” form of a wallet comes back in it", async ({ signedIn: page, user }) => {
    const { usd } = await wallets(user.id);
    for (const round of ["type", "find"]) {
      await page.goto(`/wallets/${usd.id}`);
      await hydrated(page);
      await page.getByRole("link", { name: "Income", exact: true }).click();
      const dialog = addDialog(page);
      if (round === "type") {
        await pick(dialog, "Expense"); // changed one's mind
        await amount(dialog).fill("12");
        await manage(dialog);
        await page.waitForURL(/\/categories$/);
      } else {
        await expect(amount(dialog)).toHaveValue("12");
        await expect(dialog.getByRole("radio", { name: "Expense" })).toBeChecked();
      }
    }
  });

  for (const where of ["dialog", "page"] as const) {
    test(`R2-FORM-9: an entry that is being saved does not come back as a draft (${where})`, async ({ signedIn: page, user }) => {
      await wallets(user.id);
      await page.goto(where === "page" ? "/transactions/new" : "/transactions");
      await hydrated(page);
      const form = where === "page" ? page.locator("main") : await openAddDialog(page);
      await pick(form, "Food");
      await amount(form).fill("10");
      const release = await holdPosts(page);
      await amount(form).press("Enter");
      await manage(form);
      release();
      await page.waitForURL(/\/categories$/);
      expect(await stored(user.id)).toEqual([[1_000, null]]);
      const dialog = await openAddDialog(page);
      await expect(amount(dialog)).toHaveValue("");
    });
  }
});

test.describe("before the scripts have loaded", () => {
  test("R2-FORM-10: tags that were emptied stay empty", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    const entry = await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch", tags: ["work"] });
    const release = await holdScripts(page);
    await page.goto(`/transactions/${entry.id}/edit`, { waitUntil: "commit" });
    const main = page.locator("main");
    await tags(main).fill("");
    release();
    await hydrated(page);
    await expect(tags(main)).toHaveValue("");
  });

  for (const [from, to] of [["Expense", "Transfer"], ["Transfer", "Expense"]] as const) {
    test(`R2-FORM-11: ${to} chosen in the form of the ${from.toLowerCase()} and sent is not saved, and comes back as one`, async ({ signedIn: page, user }) => {
      await wallets(user.id);
      await createCategory(user.id, { kind: "expense", name: "Books" });
      await holdScripts(page);
      await page.goto(`/transactions/new?kind=${from.toLowerCase()}`, { waitUntil: "commit" });
      const main = page.locator("main");
      await pick(main, to);
      await amount(main).fill("20");
      await main.getByRole("button", { name: `Add ${from.toLowerCase()}` }).click();
      await expect(alert(main)).toHaveText(
        `The ${to.toLowerCase()} of 20 was not saved. The page was still loading. Check the entry and save it again.`,
      );
      await expect(main.getByRole("radio", { name: to })).toBeChecked();
      await expect(amount(main)).toHaveValue("20");
      await expect(main.getByRole("button", { name: `Add ${to.toLowerCase()}` })).toBeVisible();
      expect(await stored(user.id)).toEqual([]);
    });
  }

  for (const from of ["Expense", "Transfer"] as const) {
    const to = from === "Expense" ? "Transfer" : "Expense";
    for (const how of ["sent", "switched only"] as const) {
      test(`R4-8: the wallet chosen in the form of the ${from.toLowerCase()} is that of the ${to.toLowerCase()} (${how})`, async ({ signedIn: page, user }) => {
        const { cash } = await wallets(user.id);
        const release = await holdScripts(page);
        await page.goto(`/transactions/new?kind=${from.toLowerCase()}`, { waitUntil: "commit" });
        const main = page.locator("main");
        const source = main.getByLabel("From", { exact: true });
        if (from === "Expense") await pick(main, "Cash");
        else await source.selectOption(String(cash.id));
        await pick(main, to);
        if (how === "sent") {
          await amount(main).fill("20");
          await main.getByRole("button", { name: `Add ${from.toLowerCase()}` }).click();
          await expect(alert(main)).toContainText("Check the entry and save it again.");
        }
        release();
        await hydrated(page);
        await expect(main.getByRole("radio", { name: to })).toBeChecked();
        if (to === "Transfer") {
          await expect(source).toHaveValue(String(cash.id));
          await expect(main.getByLabel("To", { exact: true })).not.toHaveValue(String(cash.id));
        } else {
          await expect(main.getByRole("radio", { name: "Cash" })).toBeChecked();
        }
      });
    }
  }

  test("R2-FORM-14: a balance typed into Reconcile stays when a date is chosen", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    const release = await holdScripts(page);
    await page.goto(`/wallets/${bank.id}?reconcile=1`, { waitUntil: "commit" });
    const balance = page.locator('input[name="actualBalance"]');
    await balance.fill("950");
    release();
    await hydrated(page);
    await page.locator("#reconcile-date").click();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Choose a date" })).toBeHidden();
    await expect(balance).toHaveValue("950");
  });
});

test("R2-FORM-5: the Until calendar of the Add dialog can be turned to the next month with the mouse", async ({ signedIn: page, user }) => {
  await wallets(user.id);
  await page.goto("/transactions");
  const dialog = await openAddDialog(page);
  await dialog.getByLabel("Repeat").selectOption("monthly");
  await dialog.locator("#add-endDate").click();
  const calendar = page.getByRole("dialog", { name: "Choose a date" });
  const next = calendar.getByRole("button", { name: /^Next month/ });
  const month = (await next.getAttribute("aria-label"))!.replace("Next month, ", "");
  // At its place on the screen: Playwright's own click would first scroll the dialog sideways.
  const box = (await next.boundingBox())!;
  const frame = (await dialog.boundingBox())!;
  expect.soft(box.x + box.width, "the arrow ends inside the dialog").toBeLessThanOrEqual(frame.x + frame.width);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(calendar.getByRole("button", { name: new RegExp(`^${month}`) })).toBeVisible();
});

test("R2-FORM-13: Escape that ends an input method's composition closes neither the dialog nor the row", async ({ signedIn: page, user, browserName }) => {
  test.skip(browserName !== "chromium", "needs the DevTools protocol");
  const { bank } = await wallets(user.id);
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch" });
  await page.goto("/transactions");
  const cdp = await page.context().newCDPSession(page);
  const composeInNote = async (form: Locator) => {
    await amount(form).fill("12.34");
    await note(form).click();
    await cdp.send("Input.imeSetComposition", { text: "ひる", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.waitForTimeout(300);
    await expect(amount(form)).toHaveValue("12.34");
    await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  };
  const dialog = await openAddDialog(page);
  await composeInNote(dialog);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /lunch/ }).click();
  await composeInNote(editor(page));
});

test.describe("a page left open overnight", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });

  /** The page is put away and taken up again a day later (its clock only; the server's stays). */
  async function nextDay(page: Page) {
    await page.clock.fastForward("24:00:00");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  }
  const day = (form: Locator, name: string) => form.getByRole("button", { name, exact: true });
  const dates = async (userId: number) => (await listTransactions(userId)).items.map((t) => t.date);

  test("FORM-27: “Today” in an Add form that nobody had begun is the new day", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.clock.install();
    await page.goto("/transactions/new");
    await hydrated(page);
    const main = page.locator("main");
    await expect(day(main, "Today")).toHaveAttribute("aria-pressed", "true");
    await nextDay(page);
    await expect(day(main, "Today")).toHaveAttribute("aria-pressed", "true");
    await amount(main).fill("12.50");
    await pick(main, "Food");
    await main.getByRole("button", { name: "Add expense" }).click();
    await expect.poll(() => dates(user.id)).toEqual([addDays(todayISO(), 1)]);
  });

  test("FORM-27: an entry that was half typed keeps its day, which is called “Yesterday” then", async ({ signedIn: page, user }) => {
    await wallets(user.id);
    await page.clock.install();
    await page.goto("/transactions");
    const dialog = await openAddDialog(page);
    await amount(dialog).fill("12.50");
    await nextDay(page);
    await expect(day(dialog, "Yesterday")).toHaveAttribute("aria-pressed", "true");
    await pick(dialog, "Food");
    await dialog.getByRole("button", { name: "Add expense" }).click();
    await expect.poll(() => dates(user.id)).toEqual([todayISO()]);
  });

  for (const how of ["refused", "unanswered", "a draft"] as const) {
    test(`R4-3: nor does one that was sent before midnight, or left and taken up again, change its day (${how})`, async ({ signedIn: page, user, context }) => {
      await wallets(user.id);
      await page.clock.install();
      await page.goto("/transactions");
      let dialog = await openAddDialog(page);
      await amount(dialog).fill("12.50");
      if (how !== "refused") await pick(dialog, "Food");
      if (how === "a draft") {
        await dialog.getByRole("link", { name: "Manage categories" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
        dialog = await openAddDialog(page);
        await expect(amount(dialog)).toHaveValue("12.50");
      } else {
        if (how === "unanswered") await context.setOffline(true);
        await dialog.getByRole("button", { name: "Add expense" }).click();
        await expect(dialog.getByText(how === "refused" ? "Choose a category." : /Check before you try again/)).toBeVisible();
        await context.setOffline(false);
      }
      await nextDay(page);
      await expect(day(dialog, "Yesterday")).toHaveAttribute("aria-pressed", "true");
      if (how === "refused") await pick(dialog, "Food");
      await dialog.getByRole("button", { name: "Add expense" }).click();
      await expect.poll(() => dates(user.id)).toEqual([todayISO()]);
    });
  }

  test("FORM-27: “Today” in a row that is opened then is the new day", async ({ signedIn: page, user }) => {
    const { bank } = await wallets(user.id);
    const date = todayISO().endsWith("-01") ? addDays(todayISO(), 1) : addDays(todayISO(), -1);
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch", date });
    await page.clock.install();
    await page.goto("/transactions?month=all");
    await hydrated(page);
    await nextDay(page);
    await page.getByRole("button", { name: /lunch/ }).click();
    await day(editor(page), "Today").click();
    await editor(page).getByRole("button", { name: "Save" }).click();
    await expect.poll(() => dates(user.id)).toEqual([addDays(todayISO(), 1)]);
  });
});
