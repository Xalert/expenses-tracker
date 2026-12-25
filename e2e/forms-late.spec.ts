import type { Locator, Page } from "@playwright/test";
import { holdPosts } from "./support/entry-form";
import { expect, hydrated, test } from "./support/fixtures";
import { seedEntry, seedRecurring, seedWallet, todayISO, type SeededUser } from "./support/seed";

// Every form of the signed-in app but the entry form (entry-form-late.spec.ts) and the import (import.spec.ts), when its
// answer does not come (R4-18) or is a refusal that comes once the page has been left (R4-17).

const LOST = "No confirmation from the server: this may or may not have been saved. Check before you try again.";

type Form = {
  name: string;
  /** Makes what the form needs and returns its page. */
  path: (user: SeededUser) => Promise<string>;
  /** Fills it in, so that the server takes it or refuses it; returns the field that Enter is pressed in. */
  fill: (page: Page, how: "right" | "wrong") => Promise<Locator>;
  /** What is said of the refusal over the next page, up to the reason. */
  said: string;
  /** Its fields are never filled in again (passwords). */
  secret?: boolean;
};

const cash = (user: SeededUser) => seedWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 5_000 });

async function typed(field: Locator, text: string) {
  await field.fill(text);
  return field;
}

const FORMS: Form[] = [
  {
    name: "a new wallet",
    path: async () => "/wallets/new",
    fill: async (page, how) => {
      await page.getByLabel("Starting balance", { exact: true }).fill(how === "right" ? "10" : "ten");
      return typed(page.getByLabel("Name", { exact: true }), "Bank");
    },
    said: "The new wallet was not added.",
  },
  {
    name: "a wallet",
    path: async (user) => `/wallets/${(await cash(user)).id}/edit`,
    fill: async (page, how) => {
      await page.getByLabel("Starting balance", { exact: true }).fill(how === "right" ? "10" : "ten");
      return typed(page.getByLabel("Name", { exact: true }), "Bank");
    },
    said: "The wallet “Cash” was not changed.",
  },
  {
    name: "a balance to reconcile",
    path: async (user) => `/wallets/${(await cash(user)).id}?reconcile=1`,
    fill: (page, how) => typed(page.getByLabel("Actual balance", { exact: true }), how === "right" ? "48.5" : "48.555"),
    said: "The wallet “Cash” was not reconciled.",
  },
  {
    name: "a repeating entry",
    path: async (user) => {
      const wallet = await cash(user);
      const entry = { walletId: wallet.id, kind: "expense", category: "Housing", amountMinor: 95_000 } as const;
      const { rule } = await seedRecurring(user.id, entry, { frequency: "monthly", interval: 1 });
      return `/recurring/${rule.id}/edit`;
    },
    fill: (page, how) => typed(page.getByLabel("Amount", { exact: true }), how === "right" ? "960" : "0"),
    said: "The repeating entry was not saved.",
  },
  {
    name: "an exchange rate",
    path: async (user) => {
      await cash(user);
      await seedWallet(user.id, { name: "Dinar", currency: "KWD" });
      return "/rates";
    },
    fill: (page, how) => typed(page.getByLabel("1 KWD ="), how === "right" ? "3.2" : "0"),
    said: "The rate for KWD was not saved.",
  },
  {
    name: "a new category",
    path: async () => "/categories",
    fill: (page, how) => typed(page.getByLabel("New expense category"), how === "right" ? "Pets" : "Food"),
    said: "The new expense category was not added.",
  },
  {
    name: "a category's name",
    path: async () => "/categories",
    fill: async (page, how) => {
      const field = page.getByLabel("New name for “Food”");
      if (!(await field.isVisible())) await page.getByRole("button", { name: /^Food / }).click();
      return typed(field, how === "right" ? "Groceries" : "Transport");
    },
    said: "The category “Food” was not changed.",
  },
  {
    name: "a budget",
    path: async (user) => {
      await cash(user);
      return "/categories";
    },
    fill: async (page, how) => {
      const field = page.getByLabel("Monthly budget for “Food”");
      if (!(await field.isVisible())) await page.getByRole("button", { name: /^Food / }).click();
      return typed(field, how === "right" ? "300" : "300.555");
    },
    said: "The budget for “Food” was not changed.",
  },
  {
    name: "a new group",
    path: async (user) => {
      await cash(user);
      return "/wallets";
    },
    fill: (page, how) => typed(page.getByLabel("New group", { exact: true }), how === "right" ? "Side" : "Personal"),
    said: "The new group was not added.",
  },
  {
    name: "a bulk edit",
    path: async (user) => {
      const wallet = await cash(user);
      await seedEntry(user.id, { walletId: wallet.id, kind: "expense", category: "Food", amountMinor: 500, date: todayISO(), note: "bread" });
      return "/transactions?select=1";
    },
    fill: async (page, how) => {
      await page.getByRole("checkbox", { name: /bread/ }).setChecked(how === "right");
      await page.getByLabel("Action", { exact: true }).selectOption("Add tag");
      return typed(page.getByLabel("Tag to add", { exact: true }), "bakery");
    },
    said: "The bulk edit was not applied.",
  },
  {
    name: "the profile",
    path: async () => "/account",
    fill: (page, how) => typed(page.getByLabel("User ID", { exact: true }), how === "right" ? "someone.else" : "no spaces"),
    said: "Your profile was not changed.",
  },
  {
    name: "the password",
    path: async () => "/account",
    fill: async (page) => {
      await page.locator("#pw-currentPassword").fill("not my password");
      await page.locator("#newPassword").fill("a-new-password-1");
      return typed(page.locator("#confirmPassword"), "a-new-password-1");
    },
    said: "Your password was not changed.",
    secret: true,
  },
  {
    name: "the end of the account",
    path: async () => "/account",
    fill: async (page) => {
      await page.locator("#delete-currentPassword").fill("not my password");
      return typed(page.locator("#confirmUsername"), "somebody");
    },
    said: "Your account was not deleted.",
  },
];

test.describe("a form of the signed-in app", () => {
  test.use({ allowConsoleErrors: [/Failed to load resource|due to access control checks/] });

  for (const { name, path, fill, said, secret } of FORMS) {
    test(`R4-17, R4-18: ${name}: no answer keeps what was typed, a late refusal is said over the next page`, async ({ signedIn: page, user }) => {
      await page.goto(await path(user));
      await hydrated(page);
      const { pathname } = new URL(page.url());

      let field = await fill(page, "right");
      const text = await field.inputValue();
      await page.route("**/*", (route) => (route.request().method() === "POST" ? route.abort("connectionreset") : route.continue()));
      // The server answers again at once, so the page is refreshed under the form.
      const refreshed = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === pathname);
      await field.press("Enter");
      await expect(page.getByRole("alert").filter({ hasText: LOST })).toBeVisible();
      await (await refreshed).finished();
      await expect(field).toHaveValue(secret ? "" : text);
      await page.unroute("**/*");

      field = await fill(page, "wrong");
      const release = await holdPosts(page);
      await field.press("Enter");
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Reports" }).click();
      release();
      await expect(page).toHaveURL(/\/reports/);
      const notice = page.getByRole("alert").filter({ hasText: said });
      await expect(notice).toHaveText(new RegExp(`^${said} \\S`));
    });
  }
});
