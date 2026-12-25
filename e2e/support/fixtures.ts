import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { seedUser, SESSION_COOKIE, type SeededUser } from "./seed";

type Fixtures = {
  /** A fresh user with default categories and group (no wallets), not yet signed in. */
  user: SeededUser;
  /** `page`, signed in as `user`. */
  signedIn: Page;
  /** Console errors and uncaught page errors seen during the test; the test fails on any (see `allowConsoleErrors`). */
  consoleErrors: string[];
  /** Patterns of console errors a test expects (e.g. an intentionally refused upload). */
  allowConsoleErrors: RegExp[];
};

/** Set the session cookie of `user` on `context`. */
export async function signInContext(context: BrowserContext, token: string, baseURL: string) {
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL, httpOnly: true, sameSite: "Lax" }]);
}

/**
 * WebKit rejects a fetch that a document navigation cancels with "Fetch API cannot load <url> due to access control
 * checks." while the old page is still alive, and Next.js's link prefetches (`?_rsc=`) surface that as an unhandled
 * rejection. So every `page.goto` that leaves a page with prefetches still in flight logged one in WebKit (Chromium and
 * Firefox stay silent). The page is gone by then, so nobody sees it; only this exact same-origin `_rsc` message is
 * ignored, and only in WebKit.
 */
// Playwright's WebKit splits the message at the URL's colon: name "Fetch API cannot load http", message "/127.0.0.1:…".
const WEBKIT_CANCELLED_PREFETCH = /^Fetch API cannot load http:\/{1,2}127\.0\.0\.1:\d+\/\S*[?&]_rsc=\S+ due to access control checks\.$/;

export const test = base.extend<Fixtures>({
  allowConsoleErrors: [[], { option: true }],
  consoleErrors: [
    async ({ page, allowConsoleErrors, browserName }, use) => {
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() !== "error") return;
        // With the address: WebKit on Linux says no more than "Failed to load resource".
        const failedLoad = msg.text().startsWith("Failed to load resource");
        errors.push(failedLoad ? `${msg.text()} [${msg.location().url}]` : msg.text());
      });
      page.on("pageerror", (err) => {
        if (browserName === "webkit" && WEBKIT_CANCELLED_PREFETCH.test(`${err.name}:${err.message}`)) return;
        errors.push(`pageerror: ${err.message}`);
      });
      await use(errors);
      const unexpected = errors.filter((e) => !allowConsoleErrors.some((re) => re.test(e)));
      expect(unexpected, "console errors").toEqual([]);
    },
    { auto: true },
  ],
  user: async ({}, use) => {
    await use(await seedUser());
  },
  signedIn: async ({ page, context, user, baseURL }, use) => {
    await signInContext(context, user.token, baseURL!);
    await use(page);
  },
});

export { expect };

/** Fail when the page scrolls sideways (the 375px rule): the document is wider than the viewport. */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `${new URL(page.url()).pathname} is ${scroll}px wide in a ${client}px viewport`).toBeLessThanOrEqual(client);
}

// From now on the server does not know the page's Server Actions, as after an update of the app; `page.unroute("**/*")`
// ends it.
export async function outdatePage(page: Page) {
  await page.route("**/*", (route) =>
    route.request().method() === "POST"
      ? route.continue({ headers: { ...route.request().headers(), "next-action": `7f${"0".repeat(40)}` } })
      : route.continue(),
  );
}

/** Wait until client components have hydrated (the shell's N shortcut and dialogs need it). */
export async function hydrated(page: Page) {
  await page.waitForFunction(() => document.readyState === "complete");
  await page.waitForLoadState("networkidle");
}

/** Hold the page's scripts back, as a slow connection does, until the returned function is called. Before `goto`. */
export async function holdScripts(page: Page): Promise<() => void> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/_next/static/**", async (route) => {
    if (route.request().resourceType() === "script") await gate;
    await route.continue();
  });
  return release;
}

/** Collects from here on what the page's live regions get to say: each text that appears in one, in order. */
export async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const texts = () =>
      [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live="polite"]')]
        .map((region) => region.textContent?.trim() ?? "")
        .filter(Boolean);
    let before = texts();
    new MutationObserver(() => {
      const now = texts();
      said.push(...now.filter((text) => !before.includes(text)));
      before = now;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said);
}
