import type { Locator, Page } from "@playwright/test";
import { addDays } from "@/lib/dates";
import { createCategory } from "@/server/categories";
import { deleteTransaction, listTransactions } from "@/server/transactions";
import { addDialog, amount, editor, holdPosts, note, openAddDialog, openDuplicate, pick, stored, wallets } from "./support/entry-form";
import { expect, holdScripts, hydrated, outdatePage, test } from "./support/fixtures";
import { seedEntry, seedTransfer, todayISO } from "./support/seed";

// The entry form when an answer comes late: the user has gone on to the next entry, another kind, another row or
// another page by then. Also what a form kept for another day or another page makes of it.

const received = (form: Locator) => form.locator('input[name="receivedAmount"]');
const tags = (form: Locator) => form.getByRole("textbox", { name: "Tags" });
const keepOpen = (dialog: Locator) => dialog.getByText("Keep open for another").click();
const alert = (form: Locator) => form.getByRole("alert");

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
    // It is about the entry before, and over once the next one is saved.
    await amount(dialog).press("Enter");
    await expect(dialog.getByRole("status")).toHaveText("Moved €20.00 from Bank to Cash");
    await expect(alert(dialog)).toHaveCount(0);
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
