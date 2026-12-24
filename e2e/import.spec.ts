import { utimesSync, writeFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { archiveCategory, createCategory } from "@/server/categories";
import { buildTransactionsCsv } from "@/server/export";
import { listWalletGroups, renameWalletGroup } from "@/server/wallet-groups";
import { listWallets } from "@/server/wallets";
import { expect, expectNoHorizontalOverflow, hydrated, outdatePage, test } from "./support/fixtures";
import { categoryByName, seedEntry, seedGroup, seedUser, seedWallet } from "./support/seed";

type Page = import("@playwright/test").Page;
const fileInput = (page: Page) => page.locator("#import-file");

/**
 * Clicks a button that sends the import form and waits for all of the answer. The result already shows while the page's
 * new content is still arriving, and WebKit and Firefox log an error when the next page load cuts that off.
 */
async function clickAndFinish(page: Page, name: string) {
  const button = page.getByRole("button", { name });
  await expect(button).toBeEnabled(); // "Import …" shows when the preview has been answered: that is not the answer to wait for
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/data"));
  await button.click();
  await (await answered).finished();
}

/** A Spendee per-wallet export: `;`-separated, every cell quoted, CRLF, signed amounts, UTC times. */
function spendeeCsv(wallet: string, currency: string, rows: { date: string; category: string; amount: string; note?: string }[]) {
  const quote = (cells: string[]) => cells.map((c) => `"${c.replace(/"/g, '""')}"`).join(";");
  const header = ["Date", "Wallet", "Type", "Category name", "Amount", "Currency", "Notes", "First name", "Last name"];
  const lines = rows.map((r) =>
    quote([r.date, wallet, r.amount.startsWith("-") ? "expense" : "income", r.category, r.amount, currency, r.note ?? "", "Jane", "Doe"]),
  );
  return [quote(header), ...lines].join("\r\n") + "\r\n";
}

test("a transactions CSV with wallet and category rows: preview first, then the confirmed import @phone", async ({ signedIn: page }) => {
  // The CSV comes from another account's export: a wallet row with its initial balance, an archived category row.
  const source = await seedUser();
  const bank = await seedWallet(source.id, { name: "Savings", currency: "CHF", initialBalanceMinor: 123_400 });
  await seedEntry(source.id, { walletId: bank.id, kind: "expense", category: "Housing", amountMinor: 50_000, date: "2026-01-05", note: "rent jan" });
  // A category the importing account does not have (an existing one of the same name would be used as it is).
  await createCategory(source.id, { name: "Old deposits", kind: "income" });
  await seedEntry(source.id, { walletId: bank.id, kind: "income", category: "Old deposits", amountMinor: 2_500, date: "2026-01-06", note: "deposit back" });
  await archiveCategory(source.id, (await categoryByName(source.id, "Old deposits")).id);
  const csv = await buildTransactionsCsv(source.id);

  await page.goto("/data");
  await hydrated(page);
  await fileInput(page).setInputFiles({ name: "transactions.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await clickAndFinish(page, "Preview import");
  const preview = page.getByRole("heading", { name: /^Ready to import/ });
  await expect(preview).toBeVisible();
  await expect(page.getByText(/New wallets:\s*Savings · CHF/)).toBeVisible();
  // A preview writes nothing.
  await page.goto("/wallets");
  await expect(page.getByRole("link", { name: /^Savings/ })).toHaveCount(0);

  await page.goto("/data");
  await hydrated(page);
  await fileInput(page).setInputFiles({ name: "transactions.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview import" }).click();
  await clickAndFinish(page, "Import 2 entries");
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();

  await page.goto("/wallets");
  // Initial balance 1,234.00 - 500.00 + 25.00.
  await expect(page.getByRole("link", { name: /^Savings .*Balance CHF\s?759\.00/ })).toBeVisible();
  await page.goto("/categories");
  await expect(page.getByRole("list", { name: "Archived · 1 category" }).getByRole("button", { name: /^Old deposits/ })).toBeVisible();

  // The same file again: everything is a duplicate.
  await page.goto("/data");
  await hydrated(page);
  await fileInput(page).setInputFiles({ name: "transactions.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText(/Nothing to import: everything in this file is already in your account/)).toBeVisible();
});

test("a Spendee .zip of per-wallet CSVs imports as one", async ({ signedIn: page }) => {
  const zip = zipSync({
    "Cash.csv": strToU8(
      spendeeCsv("Cash", "EUR", [
        { date: "2026-02-03 10:00:00", category: "Food & Drinks", amount: "-12.5", note: "lunch" },
        { date: "2026-02-04 10:00:00", category: "Salary", amount: "1500" },
      ]),
    ),
    "Card.csv": strToU8(spendeeCsv("Card", "USD", [{ date: "2026-02-05 10:00:00", category: "Travel", amount: "-80", note: "train" }])),
  });
  await page.goto("/data");
  await hydrated(page);
  await fileInput(page).setInputFiles({ name: "spendee.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: /^Ready to import · Spendee/ })).toBeVisible();
  await expect(page.getByText(/A Spendee export carries no starting balances/)).toBeVisible();
  await clickAndFinish(page, "Import 3 entries");
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  await page.goto("/transactions?month=2026-02");
  await expect(page.getByRole("button", { name: /^Food & Drinks lunch · Cash/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Travel train · Card/ })).toBeVisible();
});

test("RACE-4: a selection or option changed while its preview is being prepared discards that preview", async ({ user, signedIn: page }) => {
  await seedWallet(user.id, { name: "Cash", currency: "EUR" });
  const csv = (...notes: string[]) =>
    Buffer.from(["date,type,wallet,currency,amount,category,note", ...notes.map((n) => `2026-02-03,expense,Cash,EUR,1.00,Food,${n}`)].join("\n"));
  // Hold the first preview's answer until the selection has changed.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let sent = () => {};
  const onItsWay = new Promise<void>((resolve) => (sent = resolve));
  let first = true;
  await page.route("**/data", async (route) => {
    if (route.request().method() !== "POST" || !first) return route.fallback();
    first = false;
    sent();
    await held;
    await route.fallback();
  });
  await page.goto("/data");
  await hydrated(page);
  await fileInput(page).setInputFiles({ name: "one.csv", mimeType: "text/csv", buffer: csv("one") });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("button", { name: "Checking file…" })).toBeVisible();
  // The panel reads the file first, and does not send it at all when the selection changes before that is done.
  await onItsWay;
  await fileInput(page).setInputFiles({ name: "three.csv", mimeType: "text/csv", buffer: csv("a", "b", "c") });
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/data"));
  release();
  await answered;
  await expect(page.getByRole("button", { name: "Preview import" })).toBeEnabled();
  // The late answer is about one.csv; three.csv is what "Import" would send.
  await expect(page.getByRole("heading", { name: /^Ready to import/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Preview import" }).click();
  await page.getByRole("button", { name: "Import 3 entries" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
});

test.describe(() => {
  // WebKit logs its own failure to read the changed file.
  test.use({ allowConsoleErrors: [/WebKitBlobResource error/] });
  test("IMP-6: a file corrected after it was chosen can be chosen again, and what was previewed is what is imported", async ({ user, signedIn: page }, testInfo) => {
    await seedWallet(user.id, { name: "Cash", currency: "EUR" });
    const file = testInfo.outputPath("march.csv");
    let time = Date.now() / 1000;
    const save = (amount: string, note: string) => {
      writeFileSync(file, `date,type,wallet,currency,amount,category,note\n2026-02-03,expense,Cash,EUR,${amount},Food,${note}\n`);
      // Browsers tell a changed file by its time, in whole seconds.
      utimesSync(file, (time += 10), time);
    };
    const choose = async () => {
      const opened = page.waitForEvent("filechooser");
      await page.getByText("choose files").click();
      // Still holding the file, the input would not report the same one as chosen (Playwright always does).
      await expect(fileInput(page)).toHaveValue("");
      await (await opened).setFiles(file);
    };
    const preview = page.getByRole("button", { name: "Preview import" });
    const ready = page.getByRole("heading", { name: /^Ready to import/ });

    await page.goto("/data");
    await hydrated(page);
    save("12.505", "typo");
    await choose();
    await preview.click();
    await expect(page.getByRole("heading", { name: /^1 problem found/ })).toBeVisible();

    // Previewed again without choosing it again: Firefox reads the new contents, the others no longer can.
    save("12.50", "corrected");
    await preview.click();
    await expect(ready.or(page.getByText(/“march\.csv” cannot be read\. If it changed after you chose it, choose it again/))).toBeVisible();
    await choose();
    await preview.click();
    await expect(ready).toBeVisible();

    save("99", "saved after the preview");
    await clickAndFinish(page, "Import 1 entry");
    await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
    await page.goto("/transactions?month=2026-02");
    await expect(page.getByRole("button", { name: /^Food corrected · Cash/ })).toBeVisible();
  });

  test("R2-IMP-2: one of several files changed: all have to be chosen again, or the others are left out", async ({ signedIn: page, browserName }, testInfo) => {
    test.skip(browserName === "firefox", "reads the file as it is now");
    const files = ["january", "february"].map((name) => testInfo.outputPath(`${name}.csv`));
    for (const file of files) writeFileSync(file, "date,type,wallet,currency,amount,category\n2026-01-03,expense,Cash,EUR,1.00,Food\n");
    await page.goto("/data");
    await hydrated(page);
    await fileInput(page).setInputFiles(files);
    const later = Date.now() / 1000 + 10;
    utimesSync(files[1], later, later);
    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByText(/“february\.csv” cannot be read\. If it changed after you chose it, choose all the files again/)).toBeVisible();
  });
});

test("PAGE-14: new wallets go into the group the preview named, also when another tab chose another one since", async ({ user, signedIn: page }) => {
  const work = await seedGroup(user.id, "Work");
  const csv = "date,type,wallet,currency,amount,category,note\n2026-02-03,expense,Till,EUR,1.00,Food,x\n";
  await page.goto("/data");
  await hydrated(page);
  await fileInput(page).setInputFiles({ name: "till.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("Till · EUR in Personal")).toBeVisible();

  const other = await page.context().newPage();
  await other.goto("/data");
  await hydrated(other);
  await other.getByLabel("Group", { exact: true }).selectOption("Work");
  await expect(other.getByText("Wallets created by an import go into Work")).toBeVisible();

  await page.getByRole("button", { name: "Import 1 entry" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  const [till] = await listWallets(user.id);
  expect(till.name).toBe("Till");
  expect(till.groupId).not.toBe(work.id);
});

test("R2-IMP-3: the panel does not name another group than the preview beside it", async ({ user, signedIn: page }) => {
  await seedGroup(user.id, "Work");
  const csv = "date,type,wallet,currency,amount,category\n2026-02-03,expense,Till,EUR,1.00,Food\n";
  await page.goto("/data");
  await hydrated(page);
  const target = page.getByText(/Wallets created by an import go into/);
  await expect(target).toContainText("Personal");
  await fileInput(page).setInputFiles({ name: "till.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText("Till · EUR in Personal")).toBeVisible();

  // The top bar follows a choice in another tab (PAGE-7), the preview keeps its group (PAGE-14).
  const other = await page.context().newPage();
  await other.goto("/data");
  await hydrated(other);
  await other.getByLabel("Group", { exact: true }).selectOption("Work");
  await expect(page.getByLabel("Group", { exact: true }).locator("option:checked")).toHaveText("Work");
  await expect(page.getByText("Till · EUR in Personal")).toBeVisible();
  await expect(target).toHaveCount(0);
});

test.describe("after an update of the app", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource/] });
  test("WEB-17: the panel asks for a reload, and does not blame the connection", async ({ signedIn: page }) => {
    await page.goto("/data");
    await hydrated(page);
    const csv = "date,wallet,type,amount,currency,category\n2026-12-01,Bank,expense,1.00,EUR,Food\n";
    await fileInput(page).setInputFiles({ name: "a.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await outdatePage(page);
    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "The app has been updated since this page was opened, so nothing was saved. Reload the page and try again.",
    );
  });
});

test("PAGE-15: long names without a space do not push /data wider than a phone @phone-only", async ({ user, signedIn: page }) => {
  const [personal] = await listWalletGroups(user.id);
  await renameWalletGroup(user.id, personal.id, { name: "W".repeat(40) });
  await seedGroup(user.id, "Work");
  const csv = `date,type,wallet,currency,amount,category,note,tags\n2026-02-03,expense,${"M".repeat(60)},EUR,1.00,${"W".repeat(40)},x,${"M".repeat(40)}\n`;
  await page.goto("/data");
  await hydrated(page);
  await expect(page.getByText(/Wallets created by an import go into W+;/)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await fileInput(page).setInputFiles({ name: `${"M".repeat(80)}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: /^Ready to import/ })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Import 1 entry" }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test.describe("oversized uploads", () => {
  test("a file over 5 MB is refused before it is sent", async ({ signedIn: page }) => {
    await page.goto("/data");
    await hydrated(page);
    let posted = false;
    page.on("request", (r) => {
      if (r.method() === "POST") posted = true;
    });
    await fileInput(page).setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(5 * 1024 * 1024 + 10, "a") });
    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByText("The file is larger than 5 MB. Split it into smaller files and import them one by one.")).toBeVisible();
    expect(posted).toBe(false);
  });

  // Skip the browser-side check (as an old cached page would), so the server's own answers are seen.
  const skipBrowserCheck = () => {
    Object.defineProperty(File.prototype, "size", { get: () => 1 });
  };

  test("a CSV over 5 MB that reaches the server is refused there with the same message", async ({ signedIn: page }) => {
    await page.addInitScript(skipBrowserCheck);
    await page.goto("/data");
    await hydrated(page);
    await fileInput(page).setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.alloc(6 * 1024 * 1024 + 10, "a") });
    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByText("The file is larger than 5 MB. Split it into smaller files and import them one by one.")).toBeVisible();
  });

  test.describe(() => {
    test.use({ allowConsoleErrors: [/status of 413/] });
    test("an upload over the server's limit gets the app's message, not a generic error", async ({ signedIn: page, browserName }, testInfo) => {
      // Over the request limit (65 MiB, sized for one 64 MB backup): refused by src/proxy.ts on its Content-Length.
      // One browser is enough for a server answer, and the server reads the 66 MB while the other tests run.
      test.skip(browserName !== "chromium", "a 66 MB upload: once is enough");
      const file = testInfo.outputPath("too-big.json");
      writeFileSync(file, Buffer.alloc(66 * 1024 * 1024, "a"));
      await page.addInitScript(skipBrowserCheck);
      await page.goto("/data");
      await hydrated(page);
      await fileInput(page).setInputFiles(file);
      await page.getByRole("button", { name: "Preview import" }).click();
      await expect(
        page.getByText(
          "The upload is too large: the selected files can be at most 5 MB in total, or 64 MB for a single backup. Import them in smaller groups, or split a large CSV file.",
        ),
      ).toBeVisible();
    });
  });
});

test.describe("“Copy to clipboard” without a connection", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });
  test("PAGE-23: it says what could not be done, not the browser's “Failed to fetch”", async ({ signedIn: page }) => {
    await page.route("**/api/export/context", (route) => route.abort("internetdisconnected"));
    await page.goto("/data");
    await hydrated(page);
    await page.getByRole("button", { name: "Copy to clipboard" }).click();
    await expect(page.getByText("The wallets and categories couldn't be loaded. Try again.")).toBeVisible();
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("PAGE-24: the import panel says why its button cannot be pressed", async ({ signedIn: page }) => {
    await page.goto("/data");
    await expect(page.getByRole("button", { name: "Preview import" })).toBeDisabled();
    await expect(page.getByText("Importing needs JavaScript, which is switched off in this browser.")).toBeVisible();
  });
});
