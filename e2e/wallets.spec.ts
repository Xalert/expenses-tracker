import type { Page } from "@playwright/test";
import { addDays } from "@/lib/dates";
import { archiveWallet, deleteWallet } from "@/server/wallets";
import { holdPosts } from "./support/entry-form";
import { expect, expectNoHorizontalOverflow, holdScripts, hydrated, outdatePage, test } from "./support/fixtures";
import { seedEntry, seedGroup, seedWallet, todayISO } from "./support/seed";

test("the wallet page shows the balance after each day, and a projected one for a future-dated entry", async ({ signedIn: page, user }) => {
  const today = todayISO();
  const tomorrow = addDays(today, 1);
  test.skip(tomorrow.slice(0, 7) !== today.slice(0, 7), "needs a day after today in this month");
  const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "today" });
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Bills", amountMinor: 5_000, date: tomorrow, note: "rent" });
  await page.goto(`/wallets/${bank.id}`);
  await expect(page.getByText("Balance after €987.66", { exact: true })).toBeVisible();
  await expect(page.getByText("Balance after €937.66 · projected", { exact: true })).toBeVisible();
});

test("a wallet with a future-dated entry shows the same balance on /wallets, its page and the Overview @phone", async ({ signedIn: page, user }) => {
  const today = todayISO();
  const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "today" });
  // Far enough ahead to fall after today in any month; it is "projected", not in the balance.
  await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Bills", amountMinor: 5_000, date: addDays(today, 40), note: "rent" });

  await page.goto("/wallets");
  const card = page.getByRole("link", { name: /^Bank/ });
  await expect(card).toContainText("Balance €987.66");
  await expect(card).toContainText("€937.66 projected after later entries");
  await expect(page.getByRole("region", { name: /^EUR/ }).getByText("Total in EUR:")).toHaveCount(1);
  await expect(page.getByRole("region", { name: /^EUR/ }).getByRole("paragraph").first()).toHaveText("Total in EUR: €987.66");
  await expectNoHorizontalOverflow(page);

  await card.click();
  await expect(page).toHaveURL(new RegExp(`/wallets/${bank.id}$`));
  await expect(page.getByRole("region", { name: "Bank", exact: true }).getByRole("paragraph").first()).toHaveText("€987.66");
  await expect(page.getByText("€937.66 projected after the entries dated later")).toBeVisible();

  await page.goto("/");
  const row = page.getByRole("region", { name: "Wallets" }).getByRole("link", { name: /^Bank/ });
  await expect(row).toContainText("€987.66");
  await expect(row).not.toContainText("€937.66");
});

test.describe("reconcile balance", () => {
  test("reconcile from the ⋯ menu: the preview, the adjustment entry and the typed balance @phone", async ({ signedIn: page, user }) => {
    const today = todayISO();
    const bank = await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Food", amountMinor: 1_234, note: "lunch" });
    // A future-dated entry is "projected": the balance today, and so the reconciliation, leave it out.
    await seedEntry(user.id, { walletId: bank.id, kind: "expense", category: "Bills", amountMinor: 5_000, date: addDays(today, 3), note: "rent" });
    await page.goto(`/wallets/${bank.id}`);
    await hydrated(page);
    const balance = page.getByRole("region", { name: "Bank", exact: true }).getByRole("paragraph").first();
    await expect(balance).toHaveText("€987.66");
    await expect(page.getByText("€937.66 projected after the entries dated later")).toBeVisible();

    const trigger = page.getByRole("button", { name: "More actions for Bank" });
    await trigger.click();
    await page.getByRole("menuitem", { name: "Reconcile balance" }).click();
    const panel = page.getByRole("region", { name: "Reconcile balance" });
    const input = panel.getByLabel("Actual balance");
    await expect(input).toBeFocused();
    await expect(panel.getByText("Tracked balance at the end of today: €987.66.")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await input.fill("950");
    await expect(panel.getByText("This adds an expense of €37.66.")).toBeVisible();
    await panel.getByRole("button", { name: "Record adjustment" }).click();
    await expect(panel.getByRole("status")).toContainText("Added an expense of €37.66");
    await expect(balance).toHaveText("€950.00");
    await expect(panel.getByText("Tracked balance at the end of today: €950.00.")).toBeVisible();
    await expect(panel.getByLabel("Actual balance")).toHaveValue("");
    const entries = page.getByRole("region", { name: /^Entries in/ });
    await expect(entries.getByText("Balance adjustment").first()).toBeVisible();

    // A match records nothing.
    await panel.getByLabel("Actual balance").fill("950,00");
    await expect(panel.getByText("The balance already matches. Nothing will be added.")).toBeVisible();

    // Escape closes the panel and puts focus back on the ⋯ button.
    await panel.getByLabel("Actual balance").press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`/wallets/${bank.id}$`));
  });

  test("FORM-11: the ± button makes the balance negative, and the preview follows @phone", async ({ signedIn: page, user }) => {
    const card = await seedWallet(user.id, { name: "Card", currency: "EUR" });
    await page.goto(`/wallets/${card.id}?reconcile=1`);
    await hydrated(page);
    const panel = page.getByRole("region", { name: "Reconcile balance" });
    const input = panel.getByLabel("Actual balance");
    const minus = panel.getByRole("button", { name: "Minus sign" });
    await input.fill("12.50");
    await expect(panel.getByText("This adds income of €12.50.")).toBeVisible();
    await minus.click();
    await expect(input).toHaveValue("-12.50");
    await expect(minus).toHaveAttribute("aria-pressed", "true");
    await expect(panel.getByText("This adds an expense of €12.50.")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await panel.getByRole("button", { name: "Record adjustment" }).click();
    await expect(panel.getByRole("status")).toContainText("Added an expense of €12.50");
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the reconcile form posts and the confirmation says what was recorded", async ({ signedIn: page, user }) => {
      const cash = await seedWallet(user.id, { name: "Cash", currency: "JPY", initialBalanceMinor: 5_000 });
      await page.goto(`/wallets/${cash.id}?reconcile=1`);
      const panel = page.getByRole("region", { name: "Reconcile balance" });
      await panel.getByLabel("Actual balance").fill("5 250");
      await panel.getByRole("button", { name: "Record adjustment" }).click();
      await expect(panel.getByRole("status")).toContainText("Added income of ¥250");
      await expect(page.getByRole("region", { name: "Cash", exact: true }).getByRole("paragraph").first()).toHaveText("¥5,250");
    });
  });
});

test.describe("wallet groups", () => {
  test("move, recolour, archive and unarchive a group @phone", async ({ signedIn: page, user }) => {
    await seedGroup(user.id, "Work");
    await seedGroup(user.id, "Travel");
    await page.goto("/wallets");
    await hydrated(page);
    const groups = page.getByRole("region", { name: /^Groups · 3 groups/ });
    // The same region, found through its heading: in Playwright's Firefox (1.65, build 1572) a multi-element query
    // (allInnerTexts) under a region located by its accessible name makes the next query crash the content process
    // (SIGSEGV), even on a static one-section page.
    const list = page.getByRole("region").filter({ has: page.getByRole("heading", { name: /^Groups · 3 groups/ }) });
    const names = () => list.getByRole("listitem").getByRole("button").filter({ hasText: /wallet/ }).allInnerTexts();
    expect((await names()).map((n) => n.split("\n")[0])).toEqual(["Personal", "Work", "Travel"]);

    // Move Travel up: a plain form post.
    await groups.getByRole("button", { name: "Move Travel up" }).click();
    await expect.poll(async () => (await names()).map((n) => n.split("\n")[0])).toEqual(["Personal", "Travel", "Work"]);
    await expect(groups.getByRole("button", { name: "Move Personal up" })).toBeDisabled();

    // Recolour Work teal.
    await groups.getByRole("button", { name: /^Work / }).click();
    const name = groups.getByLabel("Name of “Work”");
    await expect(name).toBeFocused();
    const form = groups.locator("form").filter({ has: page.getByLabel("Name of “Work”") });
    await form.getByTitle("Teal").click();
    await expect(form.getByRole("radio", { name: "Teal" })).toBeChecked();
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(groups.locator('[data-group-color="teal"]')).toHaveCount(1);

    // Archive Travel (it has no wallets): it moves to the closed "Archived groups" section.
    page.once("dialog", (d) => d.accept());
    await groups.getByRole("button", { name: /^Travel / }).click();
    await groups.getByRole("button", { name: "Archive Travel" }).click();
    await expect(page.getByRole("region", { name: /^Groups · 2 groups/ })).toBeVisible();
    const archived = page.getByText("Archived groups · 1");
    await expect(archived).toBeVisible();
    await archived.click();
    // Rename it in place without unarchiving.
    await page.getByRole("button", { name: "Rename or recolour Travel" }).click();
    await expect(page.getByLabel("Name of “Travel”")).toBeFocused();
    await page.getByLabel("Name of “Travel”").fill("Trips");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Rename or recolour Trips" })).toBeFocused();
    await page.getByRole("button", { name: "Unarchive" }).click();
    await expect(page.getByRole("region", { name: /^Groups · 3 groups/ })).toBeVisible();
    await expect(page.getByText(/^Archived groups/)).toHaveCount(0);
  });

  test("PAGE-9: archiving, unarchiving and deleting a group each say so in the Groups card", async ({ signedIn: page, user }) => {
    await seedGroup(user.id, "Trips");
    await page.goto("/wallets");
    await hydrated(page);
    page.on("dialog", (d) => d.accept());
    const groups = page.getByRole("region", { name: /^Groups ·/ });
    const said = groups.getByRole("status").first();
    const archive = async () => {
      await groups.getByRole("button", { name: /^Trips / }).click();
      await groups.getByRole("button", { name: "Archive Trips" }).click();
      await expect(said).toHaveText("Archived the group “Trips”.");
    };
    await archive();
    // The row was open: the focus goes to the next one, not to the top of the page.
    await expect(groups.getByRole("button", { name: /^Personal / })).toBeFocused();
    await page.getByText("Archived groups · 1").click();
    await page.getByRole("button", { name: "Unarchive" }).click();
    await expect(said).toHaveText("Unarchived the group “Trips”.");
    await archive();
    await page.getByText("Archived groups · 1").click();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(said).toHaveText("Deleted the group “Trips”.");
  });

  test("create a group with two wallets ticked, then move a wallet into another group from its row @phone", async ({ signedIn: page, user }) => {
    await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 1_000 });
    await seedWallet(user.id, { name: "Company card with a rather long name for a narrow screen", currency: "EUR", initialBalanceMinor: 2_000 });
    await seedWallet(user.id, { name: "Shop till", currency: "USD", initialBalanceMinor: 0 });
    await page.goto("/wallets");
    await hydrated(page);
    const groups = page.getByRole("region", { name: /^Groups · 1 group/ });

    await groups.getByLabel("New group", { exact: true }).fill("Business");
    await groups.getByText("Move wallets into it").click();
    const choices = groups.getByRole("list", { name: "Wallets to move into the new group" });
    await choices.getByRole("checkbox", { name: /^Company card/ }).check();
    await choices.getByRole("checkbox", { name: /^Shop till/ }).check();
    await expectNoHorizontalOverflow(page);
    await groups.getByRole("button", { name: "Add", exact: true }).click();
    const card = page.getByRole("region", { name: /^Groups · 2 groups/ });
    await expect(card.getByText("Added the group “Business” with 2 wallets.", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Business 2 wallets/ })).toBeVisible();
    const business = page.getByRole("region", { name: "Business", exact: true });
    await expect(business.getByRole("link", { name: /^Company card/ })).toBeVisible();
    await expect(business.getByRole("link", { name: /^Shop till/ })).toBeVisible();
    await expect(business.getByRole("link", { name: /^Bank/ })).toHaveCount(0);

    // Move Bank into Business from its row: only the wallets of other groups are offered.
    await card.getByRole("button", { name: /^Business 2 wallets/ }).click();
    const here = card.getByRole("list", { name: "Wallets to move to Business" });
    await expect(here.getByRole("checkbox")).toHaveCount(1);
    await here.getByRole("checkbox", { name: /^Bank/ }).check();
    await expectNoHorizontalOverflow(page);
    await card.getByRole("button", { name: "Move here" }).click();
    await expect(card.getByText("Moved Bank to Business.", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Business 3 wallets/ })).toBeVisible();
    await expect(business.getByRole("link", { name: /^Bank/ })).toBeVisible();
    await expect(card.getByRole("button", { name: /^Business 3 wallets/ })).toBeFocused();
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the new-group form posts with the ticked wallets", async ({ signedIn: page, user }) => {
      await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 1_000 });
      await seedWallet(user.id, { name: "Till", currency: "EUR", initialBalanceMinor: 0 });
      await page.goto("/wallets");
      const groups = page.getByRole("region", { name: /^Groups/ });
      await groups.getByLabel("New group", { exact: true }).fill("Shop");
      await groups.getByText("Move wallets into it").click();
      await groups.getByRole("checkbox", { name: /^Till/ }).check();
      await groups.getByRole("button", { name: "Add", exact: true }).click();
      await expect(page.getByRole("region", { name: "Shop", exact: true }).getByRole("link", { name: /^Till/ })).toBeVisible();
      await expect(page.getByRole("region", { name: "Personal", exact: true }).getByRole("link", { name: /^Bank/ })).toBeVisible();
    });
  });

  test("with two groups the top bar switcher scopes the Overview", async ({ signedIn: page, user }) => {
    const work = await seedGroup(user.id, "Work");
    await seedWallet(user.id, { name: "Bank", currency: "EUR", initialBalanceMinor: 1_000 });
    await seedWallet(user.id, { name: "Company card", currency: "EUR", initialBalanceMinor: 2_000, groupId: work.id });
    await page.goto("/");
    await hydrated(page);
    const switcher = page.getByRole("banner").getByRole("combobox");
    await switcher.selectOption({ label: "Work" });
    await expect(page.getByRole("region", { name: "Wallets" }).getByRole("link", { name: /^Company card/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Wallets" }).getByRole("link", { name: /^Bank/ })).toHaveCount(0);
  });

  test("PAGE-7: a group chosen in one tab is the one another tab names and shows, after one refresh", async ({ signedIn: page, context, user }) => {
    const work = await seedGroup(user.id, "Work");
    await seedWallet(user.id, { name: "Bank", currency: "EUR" });
    await seedWallet(user.id, { name: "Company card", currency: "EUR", groupId: work.id });
    const other = await context.newPage();
    await page.goto("/wallets");
    await other.goto("/account");
    const switcher = (tab: Page) => tab.getByRole("banner").getByRole("combobox");
    /** The pages a tab has asked the server for from here on, without link prefetches. */
    const asked = async (tab: Page) => {
      await hydrated(tab);
      const paths: string[] = [];
      tab.on("request", (request) => {
        const headers = request.headers();
        if (!headers.rsc || headers["next-router-prefetch"] || headers["next-router-segment-prefetch"]) return;
        if (request.method() === "GET") paths.push(new URL(request.url()).pathname);
      });
      return paths;
    };
    const [here, there] = [await asked(page), await asked(other)];

    for (let i = 0; i < 2; i++) {
      await switcher(other).selectOption({ label: "Work" });
      await expect(switcher(page)).toHaveValue(String(work.id));
      await expect(page.getByRole("link", { name: /^Company card/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Bank/ })).toHaveCount(0);
      await switcher(page).selectOption({ label: "All groups" });
      await expect(switcher(other)).toHaveValue("");
    }
    // One refresh for each change made in the other tab: the tabs do not keep each other busy.
    expect({ here, there }).toEqual({ here: ["/wallets", "/wallets"], there: ["/account", "/account"] });

    // An entry being typed is left as it is.
    await page.getByRole("link", { name: "Add transaction" }).click();
    const note = page.getByRole("dialog", { name: "Add transaction" }).getByRole("textbox", { name: "Note" });
    await note.fill("half typed");
    await switcher(other).selectOption({ label: "Work" });
    await expect(switcher(page)).toHaveValue(String(work.id));
    await expect(note).toHaveValue("half typed");
  });

  /** Two groups with one wallet each, "Alpha card" and "Beta card", and the first tab on /wallets with Alpha chosen. */
  async function alphaChosen(page: Page, userId: number) {
    for (const name of ["Alpha", "Beta"]) {
      const { id: groupId } = await seedGroup(userId, name);
      const card = await seedWallet(userId, { name: `${name} card`, currency: "EUR", groupId });
      await seedEntry(userId, { walletId: card.id, kind: "expense", category: "Food", amountMinor: 1_000 });
    }
    await page.goto("/wallets");
    await hydrated(page);
    await page.getByRole("banner").getByRole("combobox").selectOption({ label: "Alpha" });
    await expect(page.getByRole("link", { name: /^Beta card/ })).toHaveCount(0);
  }
  const shown = (tab: Page) => tab.getByRole("banner").getByRole("combobox").locator("option:checked");

  test("R2-PAGE-1: a tab still loading while another one changes the group names the group its pages are about", async ({ signedIn: page, context, user }) => {
    await alphaChosen(page, user.id);
    const other = await context.newPage();
    const arrive = await holdScripts(other);
    await other.goto("/wallets", { waitUntil: "commit" });
    await expect(shown(other)).toHaveText("Alpha");
    await page.getByRole("banner").getByRole("combobox").selectOption({ label: "Beta" });
    await expect(page.getByRole("link", { name: /^Beta card/ })).toBeVisible();
    arrive();
    await hydrated(other);
    await expect(shown(other)).toHaveText("Beta");
    await expect(other.getByRole("link", { name: /^Beta card/ })).toBeVisible();
    await expect(shown(page)).toHaveText("Beta");
  });

  test("R2-PAGE-2: after Back to a page that is loaded again the switcher names the group the page is about", async ({ signedIn: page, user }) => {
    await alphaChosen(page, user.id);
    // Two whole page loads with Alpha (a bookmark, a typed address), and Beta chosen on the second page.
    await page.goto("/wallets");
    await hydrated(page);
    await page.goto("/transactions");
    await hydrated(page);
    await page.getByRole("banner").getByRole("combobox").selectOption({ label: "Beta" });
    await expect(page.getByText("Beta card").first()).toBeVisible();
    await page.goBack();
    await hydrated(page);
    await expect(page.getByRole("link", { name: /^Beta card/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Alpha card/ })).toHaveCount(0);
    await expect(shown(page)).toHaveText("Beta");
  });
});

test.describe("after an update of the app", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource/] });
  test("WEB-17: a form says why it is refused, and keeps what was typed", async ({ signedIn: page }) => {
    await page.goto("/wallets/new");
    await hydrated(page);
    const name = page.getByLabel("Name", { exact: true });
    await name.fill("Bank");
    await outdatePage(page);
    await page.getByRole("button", { name: "Create wallet" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "The app has been updated since this page was opened, so nothing was saved. Reload the page and try again.",
    );
    await expect(name).toHaveValue("Bank");
  });
});

test.describe("an answer that comes late", () => {
  test("R4-5: a group's name being typed keeps the focus when the one before it is saved", async ({ signedIn: page, user }) => {
    await seedGroup(user.id, "Business");
    await page.goto("/wallets");
    await hydrated(page);
    const groups = page.getByRole("region", { name: /^Groups ·/ });
    await groups.getByRole("button", { name: /^Business / }).click();
    await page.getByLabel("Name of “Business”").fill("Firm");
    const release = await holdPosts(page);
    await page.keyboard.press("Enter");
    await groups.getByRole("button", { name: /^Personal / }).click();
    const name = page.getByLabel("Name of “Personal”");
    await name.click();
    await page.keyboard.press("End");
    await page.keyboard.type("A");
    release();
    await expect(groups.getByRole("button", { name: /^Firm / })).toBeVisible();
    await page.keyboard.type("B");
    await expect(name).toHaveValue("PersonalAB");
  });

  test("R4-1: a group's row opened again while its save runs shows the new name and colour", async ({ signedIn: page, user }) => {
    await seedGroup(user.id, "Business");
    await page.goto("/wallets");
    await hydrated(page);
    const row = page.getByRole("region", { name: /^Groups ·/ }).getByRole("button", { name: /^(Business|Firm) / });
    await row.click();
    const panel = page.getByRole("region", { name: /^Edit / });
    await panel.getByLabel("Name of “Business”").fill("Firm");
    await panel.getByTitle("Teal").click();
    const release = await holdPosts(page);
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await row.click();
    await row.click();
    release();
    await expect(panel.getByLabel("Name of “Firm”")).toHaveValue("Firm");
    await expect(panel.getByRole("radio", { name: "Teal" })).toBeChecked();
  });

  test("R4-5: an archive refused after its menu was closed is said over the page @phone", async ({ signedIn: page, user }) => {
    const cash = await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    await page.goto(`/wallets/${cash.id}`);
    await hydrated(page);
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "More actions for Cash" }).click();
    const release = await holdPosts(page);
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await deleteWallet(user.id, cash.id); // in another tab
    release();
    const said = page.getByRole("alert").filter({ hasText: "Cash" });
    await expect(said).toHaveText("The wallet “Cash” was not archived. Wallet not found.");
    await expect(said).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(said).toHaveCount(0);
  });

  test("R4-5: so is an unarchive refused after the page was left", async ({ signedIn: page, user }) => {
    const old = await seedWallet(user.id, { name: "Old", currency: "EUR" });
    await archiveWallet(user.id, old.id);
    await page.goto("/wallets");
    await hydrated(page);
    const release = await holdPosts(page);
    await page.getByRole("button", { name: "Unarchive" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
    await deleteWallet(user.id, old.id); // in another tab
    release();
    await expect(page).toHaveURL(/\/reports/);
    await expect(page.getByRole("alert").filter({ hasText: "Old" })).toHaveText(
      "The wallet “Old” was not unarchived. Wallet not found.",
    );
  });
});

test("R3-6: “Move here” with nothing ticked puts the focus on the wallets, which read the error out", async ({ signedIn: page, user }) => {
  await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  await seedGroup(user.id, "Side");
  await page.goto("/wallets");
  await hydrated(page);
  await page.getByRole("button", { name: /^Side\b/ }).click();
  await page.getByRole("button", { name: "Move here" }).press("Enter");
  const cash = page.getByRole("list", { name: "Wallets to move to Side" }).getByRole("checkbox", { name: /^Cash/ });
  await expect(cash).toBeFocused();
  await expect(cash).toHaveAccessibleDescription("Choose at least one wallet.");
});
