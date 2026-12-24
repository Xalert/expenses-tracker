import type { Locator, Page, Route } from "@playwright/test";
import { listTransactions } from "@/server/transactions";
import { expect, hydrated } from "./fixtures";
import { seedWallet } from "./seed";

// What the specs about the entry form share (entry-form.spec.ts, entry-form-late.spec.ts).

/** Two EUR wallets and a USD one for `userId`. */
export async function wallets(userId: number) {
  const bank = await seedWallet(userId, { name: "Bank", currency: "EUR", initialBalanceMinor: 100_000 });
  const cash = await seedWallet(userId, { name: "Cash", currency: "EUR", initialBalanceMinor: 5_000 });
  const usd = await seedWallet(userId, { name: "Dollars", currency: "USD", initialBalanceMinor: 20_000 });
  return { bank, cash, usd };
}

export const addDialog = (page: Page) => page.getByRole("dialog", { name: "Add transaction" });

export async function openAddDialog(page: Page) {
  await hydrated(page);
  // N works outside text fields only.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("n");
  await expect(addDialog(page)).toBeVisible();
  return addDialog(page);
}

/** "Duplicate" in the row of the entry with `note`. */
export async function openDuplicate(page: Page, note: string) {
  await hydrated(page);
  await page.getByRole("button", { name: new RegExp(note) }).click();
  await page.getByRole("link", { name: "Duplicate" }).click();
  await expect(addDialog(page)).toBeVisible();
  return addDialog(page);
}

export const amount = (form: Locator) => form.locator('input[name="amount"]');
export const note = (form: Locator) => form.getByRole("textbox", { name: "Note" });
/** A pill or a segment by its text. */
export const pick = (form: Locator, text: string) => form.locator("label").filter({ hasText: new RegExp(`^${text}$`) }).click();

/** The open row's editor in a list. */
export const editor = (page: Page) => page.getByRole("region", { name: /^Edit / });

/** Holds every form post back until the returned function is called; `then` says how it ends (default: normally). */
export async function holdPosts(
  page: Page,
  then: (route: Route) => Promise<void> = (route) => route.continue(),
): Promise<() => void> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate;
    await then(route);
  });
  return () => release();
}

/**
 * The server gets every form post at once, and its answer is held back; `lose` drops it (a broken connection), and `received`
 * waits until the server has had one post.
 */
export async function holdAnswers(page: Page) {
  let lose = () => {};
  const gate = new Promise<void>((resolve) => (lose = resolve));
  let posts = 0;
  await page.route("**/*", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fetch();
    posts++;
    await gate;
    await route.abort("connectionreset");
  });
  return { lose: () => lose(), received: () => expect.poll(() => posts).toBe(1) };
}

/** The user's stored entries, newest first: [amount in minor units, note]. */
export const stored = async (userId: number) =>
  (await listTransactions(userId)).items.sort((a, b) => b.id - a.id).map((t) => [t.amountMinor, t.note]);
