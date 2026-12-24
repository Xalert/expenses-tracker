# Expenses Tracker — build spec

Multi-user web app for logging income, expenses and transfers across wallets held in different currencies.
This file is the contract between the planner and the executor agents. If you must deviate from it, update
this file in the same change and call the deviation out in your final report.

## Stack

- Next.js 16 (App Router, `src/` dir, TypeScript strict, Turbopack), React 19, React Server Components.
  **`cacheComponents` is off** (classic dynamic rendering): every page reads the session cookie, so pages and
  layouts can `await requireUser()` at the top level without `<Suspense>` boundaries. Don't use `'use cache'`.
- Tailwind CSS v4
- PostgreSQL 17 via Drizzle ORM + `pg` (node-postgres, a `Pool` of at most 10). `DATABASE_URL` is a `postgres://`
  URL (required in production; development defaults to `postgres://expenses:expenses@localhost:5433/expenses`,
  started with `npm run db:up`). SQLite support was removed on 2026-11-09.
- Migrations generated with `drizzle-kit` into `drizzle/` and **applied automatically on first DB access**, so
  `npm run db:up && npm run dev` works with no extra step.
- Validation with `zod`. Tests with `vitest`; services run against an in-memory PGlite (`@electric-sql/pglite`,
  Postgres compiled to WASM), so `npm test` needs no Docker and no running Postgres.
- No external auth provider, no REST API layer: pages read through services in Server Components and mutate
  through Server Actions.
- npm scripts: `dev`, `build`, `start`, `lint`, `typecheck` (`tsc --noEmit`), `test` (`vitest run`),
  `test:e2e` (`scripts/e2e.mjs`: the Playwright browser tests in `e2e/` against a production build on a throwaway
  Postgres, see below), `db:generate`, `db:seed` (demo user + sample data for local development; demo login
  `demo@example.com` / `demo-password`). `build`/`start` force `NODE_ENV=production` (a global
  `NODE_ENV=development` in the shell otherwise breaks prerendering) through `scripts/next-production.mjs`, which
  sets it and runs `next build` / `next start`, so they work in any shell, Windows `cmd` included.
- Tests live in `tests/*.test.ts(x)`. `tests/helpers.ts` gives `useFreshDb()` (async: truncates every app table of the
  file's in-memory PGlite, restarting identities, installs it via `setDb` and returns it) and `await makeUser(db, email)` (user + default categories, `cat(name)` → category id).
- End-to-end tests live in `e2e/*.spec.ts` (Playwright: Chromium, Firefox, WebKit; `playwright.config.ts`). `scripts/e2e.mjs` starts
  `compose.e2e.yaml` (project `expenses-tracker-e2e`, `127.0.0.1:5434`, tmpfs) unless `E2E_DATABASE_URL` is set,
  builds (unless `E2E_SKIP_BUILD=1`), copies `.next/static` and `public/` into the standalone output as the
  Dockerfile does, runs `playwright test` (its `webServer` starts `node .next/standalone/server.js` with
  `EXCHANGE_RATES=false`) and runs `compose down -v` afterwards, also on failure. The config refuses a database whose
  name lacks `e2e` (or on port 5433); `e2e/global-setup.ts` empties it first. Seeding goes through the services
  (`e2e/support/seed.ts`, `server-only` stubbed by `e2e/tsconfig.json`), one fresh user per test; a session is a
  `sessions` row plus the `et_session` cookie (read over plain HTTP too, see Auth). Projects: `desktop` 1280px (all but
  `@phone-only`) in Chromium, with the same tests as `desktop-firefox` and `desktop-webkit`; `phone` 375px with touch (`@phone` and `@phone-only`) in
  Chromium, and the same as `phone-webkit`. The `consoleErrors` fixture fails a test on any console error or uncaught
  page error unless it lists the pattern in `allowConsoleErrors`; in WebKit it also ignores the "Fetch API cannot
  load …?_rsc=… due to access control checks." rejection of a Next.js prefetch that a `page.goto` cancelled. vitest only includes `tests/**`.

- **Development database.** `compose.dev.yaml` runs `postgres:17-alpine` (user, password and database
  `expenses`; port `127.0.0.1:5433`; named volume `expenses-dev-pg`; an init script creates a second database
  `expenses_demo`). `npm run db:up` starts it and waits until healthy; `npm run db:down` stops it (the volume stays).
  `npm run dev` uses the default `postgres://expenses:expenses@localhost:5433/expenses`, which is the owner's REAL
  data from now on.
- **`npm run db:reset -- --demo`** puts the database into the demo state: every row of every app table is deleted
  (one `TRUNCATE … RESTART IDENTITY CASCADE`), then the demo user and sample data are seeded (same as `db:seed`), and
  the demo login is printed. **`npm run db:reset -- --clean`** deletes every row and leaves an empty, migrated
  database. Both keep the database (a running dev server keeps working), run migrations first, and refuse to run
  against a database with data unless confirmed; there is no file to copy any more, so before confirming they print
  a hint to take a backup with the app's JSON export or `pg_dump`. `--no-backup` is accepted and ignored. **`--yes` is
  honoured only when `DATABASE_URL` is set explicitly on that command** (scratch databases); the default dev
  database (an unset `DATABASE_URL`, or any spelling of `DEFAULT_DEV_DATABASE_URL`) always asks, and the answer must
  be the word `reset` — a stray `--yes` or `y` can never wipe it. "Any spelling" is decided by
  `mayBeDefaultDevDatabase` in `scripts/reset-password.mjs` (shared with the password reset below): it resolves the
  URL the way `pg` does (`?host=` / `?port=` override the URL's own, the database is the path, an empty path falls
  back to `PGDATABASE` then the user, a missing host or port to `PGHOST` / `PGPORT` then localhost:5432) and treats
  as the default any `postgres:` / `postgresql:` URL that lands on port 5433 and database `expenses`
  (percent-decoded) **on any host**, whatever the credentials and other query parameters: no list of loopback
  spellings is complete (`127.1`, `localhost.`, `2130706433`, a name in /etc/hosts, the machine's own name), so the
  host is not looked at; a URL it cannot read counts as the default too. Another port (5432) or database
  (`expenses_demo`) is a scratch database. Not a terminal and no usable `--yes` → refuse. They refuse
  outright when `NODE_ENV=production`. Without `--demo`/`--clean` they print usage and exit 1.
- **Demo mode on its own database.** `npm run dev:demo` runs the seed and then `next dev`, `npm run demo:reset` the
  reset with `--demo --yes`, each step through `node scripts/with-demo-db.mjs <command…>`, which sets
  `DATABASE_URL=postgres://expenses:expenses@localhost:5433/expenses_demo` for the command (any shell, Windows `cmd`
  included). An inherited `DATABASE_URL` is replaced; the only override, `DEMO_DATABASE_URL` (another host or
  port), is refused unless its database is `expenses_demo`. Neither can reach `expenses`. `npm run dev` stays on
  the real database. Scratch databases: put `DATABASE_URL=postgres://…/<scratch>` inline on the same command.
- **Password reset in development.** `DATABASE_URL=<url> npm run user:reset-password -- <user ID or email>
  [--stdin]` or `make reset-password ID=<user>` (always `expenses_demo`) run `scripts/reset-password.mjs` (Auth →
  "Forgotten password"). It needs `DATABASE_URL` and, outside production, refuses any spelling of `DEFAULT_DEV_DATABASE_URL` (or a URL it
  cannot read; the same check as `db:reset --yes`);
  `tests/reset-password.test.ts` keeps its copy of that URL and of the minimum password length in step.
- **Demo login in the terminal.** When the dev server (`next dev`) opens the database and a user with user ID
  `demo` exists, it logs one line: `[demo] Sign in with user ID demo / password demo-password (if unchanged)`.
  Never in production builds. `db:seed` and `db:reset --demo` print the same line.
- As built: `scripts/reset.ts` and `scripts/seed.ts` share `src/server/maintenance.ts` (`appTables` from
  `information_schema.tables` in schema `public`, `wipeAllData` returning the row counts taken before the truncate,
  `findDemoUser`, `seedDemoData`) and `src/lib/demo.ts` (`DEMO_USER`, `demoLoginLine`); drizzle's own table lives in
  schema `drizzle` and is never touched. The startup line comes from `logDemoLogin` (async) in
  `src/db/index.ts`, called by `getDb()` only when `NEXT_RUNTIME` is set (the scripts print it themselves); since
  the dev server opens the database lazily, the line appears on its first request, not at boot. The scripts print a
  "Database: …" line from `describeDatabase(url)` (password masked).
- The README is a landing page: what the app is, the Docker quick start, a pointer to `docs/SELF-HOSTING.md`
  (reverse proxies, backup/restore, upgrading, standalone without Docker) and links to the other docs.
  `docs/DEVELOPMENT.md` → "Run it" is the five-minute path from a clone (install, `npm run db:up`, run, demo
  login, reset), followed by debugging, the script table and the code layout.

## Domain rules

- **Money** is stored as integer **minor units** (`amountMinor`), never floats. The number of decimals comes
  from the currency: `currencyDecimals` in `src/lib/money.ts`, a **fixed table** (`OTHER_DECIMALS`: JPY and 32 others 0,
  KWD and 5 others 3; every other currency 2). Never `Intl`, whose digits differ between the server, Chrome, Firefox and
  Safari and change with their ICU version (HUF 0 or 2, RSD 0 or 2). Changing an entry of the table takes a migration
  that rescales the amounts stored in that currency. Stored amounts are always **positive**; the sign comes from the
  transaction kind.
  **Cap:** an amount (an entry's, a transfer's received amount, a budget) and the absolute value of an initial
  balance or a reconciled balance are at most `MAX_AMOUNT_MINOR` = 10^13 minor units (`src/lib/money.ts`; e.g.
  €100,000,000,000.00, ¥10,000,000,000,000, KWD 10,000,000,000.000), so formatting stays exact and sums keep their
  precision. `parseAmount` returns null above it (the forms then say "The largest amount is €100,000,000,000.00.",
  `amountTooLargeMessage`), the services refuse it (VALIDATION on the amount field: `assertPositiveAmount` "That
  amount is too large.", "That initial balance is too large.", "That balance is too large."), and every import
  format refuses it as a problem (CSV through `parseAmount`, Spendee through `parseDecimalRounded`, the backup's
  zod schema), so nothing above it can be stored by any path.
- **Wallet** (a.k.a. account): belongs to one user and to exactly one **wallet group** (see "Wallet groups"), has a name, one ISO-4217 currency (immutable after
  creation), and an initial balance. `balance = initial + Σ income + Σ transfer_in − Σ expense − Σ transfer_out`,
  over the entries dated **on or before a day**. A wallet's balance, wherever it is shown as its current balance
  (/wallets, the wallet page, the Overview's Wallets card for the current month, their totals and the converted
  "Total in <currency>"), is the balance at the end of the **user's today** (`todayInZone(user.timeZone)`, passed in
  by the caller): future-dated entries are not in it, and where they change it /wallets and the wallet page show
  the "projected" balance beside it. A past month's Wallets card uses that month's last day instead.
  A wallet with transactions cannot be deleted, only archived (hidden from pickers and dashboard totals; its
  history stays visible). A wallet with no transactions can be deleted.
  - **Reconciling** a wallet: the user gives its actual balance (in the wallet's currency, may be negative) and a
    date (default today, never after the user's today). The difference = actual − the balance at the end of that
    date (initial + every entry dated on or before it, transfers included; later entries left out, as the wallet
    page's "projected" days). Positive → one **income** entry, negative → one **expense**, dated that day, of
    `|difference|`, with no note (the category names it), in the user's category "Balance adjustment" of that kind (matched
    ignoring case; created when missing; an archived one is used as it is and stays archived). Zero → nothing is
    recorded. It is an ordinary entry (editable, deletable, counted in the month's figures); the initial balance is
    never changed. Refused for an archived wallet or one in an archived group, as any new entry.
- **Category** ("transaction type"): per user, has a `kind` (`expense` | `income`). Seeded on registration:
  expense → Food, Groceries, Bills, Transport, Housing; income → Salary, Refund, Extra Income.
  The defaults are only a starting point: users add, rename, archive and remove categories freely at `/categories`,
  and a seeded category is no different from one the user created.
  - Name: trimmed, inner whitespace collapsed, 1–40 characters, unique per user and kind **ignoring case**
    (compare case-folded in the service; the DB index stays as it is — no migration).
  - `kind` can be switched (expense ↔ income) **only while no transaction uses the category**; with transactions
    the change is refused with the reason (it would turn those expenses into income, or the other way round). The
    name must be free in the new kind.
  - A category can be **archived** (and unarchived): it is hidden from the entry form's pickers and takes no new
    entries — except that an entry which already uses it keeps it (shown, selected, "(archived)") when edited, as
    with archived wallets. Its entries stay everywhere else: reports, Overview, the Categories page (under
    "Archived"), history filters, and both exports. An archived category can still be renamed and removed.
  - Removing an **unused** category deletes it. Removing a category **with transactions** requires a
    replacement of the same kind: an existing **active** category, or a **new** one named in the removal form;
    the new category (if any) is created, the transactions are moved there and the old category is deleted, in
    one DB transaction. So the only category of its kind can always be removed (into a new one), or archived
    instead.
  - A user may end up with no (active) categories of a kind; the transaction form then shows an empty state linking to
    `/categories` instead of an empty picker.
- **Transaction**: wallet, kind, category (kind must match), positive amount in the wallet's currency,
  calendar date (`YYYY-MM-DD` string, no time zone), optional note.
- **Transfer**: moves money between two different wallets of the same user. Stored as one `transfers` row plus
  two transaction legs (`transfer_out` on the source wallet, `transfer_in` on the destination) written in a single
  DB transaction. Same currency → both legs carry the same amount. Different currencies → the user enters both
  the amount sent and the amount received (no exchange-rate service). Legs are only ever edited/deleted through
  the transfer, never individually.
- **Text** (every name, note and tag, typed or imported) loses NUL characters, and half of a surrogate pair becomes the
  replacement character, before it is checked, compared or stored (`storableText`, `src/lib/text.ts`): Postgres can hold
  neither, and an import must find again what it stored.
- **No currency conversion, except the "All in <currency>" views.** Totals are grouped per currency everywhere
  except, in their default "All in <currency>" view, the Overview, the /transactions day strip, /categories and
  /reports,
  which convert every wallet into the selected currency (amounts at each day's rate; the Overview's Wallets total
  at the rate of the day its balances are for: today, or a past month's last day; see Overview → "Converted
  view"). Wallet pages never convert (one wallet is one currency). Nothing converted is ever stored; only the
  rates are (`exchange_rates`, and the user's own rates in `manual_exchange_rates`, see "Exchange rates").
- Every query and mutation is scoped by `userId`; a user can never read or touch another user's rows.

## Data model (Drizzle, `src/db/schema.ts`)

Integer identity primary keys (`generatedByDefaultAsIdentity`); foreign keys always enforced. Money columns
(`*_minor`) are `bigint` in `mode: "number"` (the old range); `createdAt`, `expiresAt`, `archivedAt` are
`timestamptz` (`timestamp` with time zone, `mode: "date"`, `createdAt` defaults to `now()`); calendar `date` columns
stay `text` (`YYYY-MM-DD`, compared as strings); `kind` columns are `text` with a CHECK. Aggregates (`sum` of
bigint is `numeric`, `count` is `bigint`) are mapped to `number` in the queries.

| table | columns |
|---|---|
| `users` | `id`, `username` (the "user ID": stored lowercased, required), `email` (nullable; stored lowercased), `firstName` (nullable), `lastName` (nullable), `passwordHash`, `timeZone` (`time_zone`, nullable: the account's IANA time zone, canonical spelling; migration `0004_account-time-zone`), `createdAt`; unique expression indexes `users_username_lower_uq` on `lower(username)` and `users_email_lower_uq` on `lower(email)` (migration `0002_lower-unique-users`; NULL emails never collide) |
| `sessions` | `id`, `tokenHash` (unique, sha256 of the cookie token), `userId` → users (cascade), `expiresAt`, `createdAt`, `userAgent` (`user_agent`, nullable: the `User-Agent` at sign-in, trimmed, at most 256 characters), `lastUsedAt` (`last_used_at`, default now; migration `0006_sessions-devices`, which sets it to `created_at` for sessions that already existed) |
| `wallet_groups` | `id`, `userId` → users (cascade), `name`, `position` (int, display order), `color` (nullable, a palette key), `archivedAt` (nullable), `createdAt`; index on `userId` (names are unique per user ignoring case, checked in the service while it holds the account's row, `lockAccount`) |
| `wallets` | `id`, `userId` → users (cascade), `groupId` → wallet_groups (restrict), `name`, `currency` (3-letter code), `initialBalanceMinor` (bigint, may be negative), `archivedAt` (nullable), `createdAt`; indexes on `userId` and `groupId` |
| `categories` | `id`, `userId` → users (cascade), `name`, `kind` (`expense`\|`income`), `archivedAt` (nullable, added by `0003_categories-archive`), `color` (nullable, a key of the wallet-group palette; migration `0007`), `createdAt`; unique (`userId`, `kind`, `name`) |
| `transfers` | `id`, `userId` → users (cascade), `date`, `note` (nullable), `createdAt` |
| `transactions` | `id`, `userId` → users (cascade), `walletId` → wallets (restrict), `kind` (`expense`\|`income`\|`transfer_out`\|`transfer_in`), `categoryId` → categories (restrict, null for transfer legs), `amountMinor` (bigint > 0), `date` (`YYYY-MM-DD`), `note` (nullable), `transferId` → transfers (cascade, null for non-transfers), `recurringId` → recurring_transactions (**set null**; the rule that created the entry, migration `0007`), `createdAt`; indexes on (`userId`, `date`), (`walletId`, `date`), (`transferId`), (`recurringId`) |
| `budgets` | a monthly spending limit: `id`, `userId` → users (cascade), `categoryId` → categories (cascade; **NULL = the overall budget**), `currency` (3 letters), `amountMinor` (> 0), `createdAt`; partial unique indexes: one per (`userId`, `categoryId`) where a category is set, one per `userId` where it is NULL. One amount for every month (no history) |
| `recurring_transactions` | a repeating expense or income: `id`, `userId` → users (cascade), `walletId` → wallets (cascade), `kind` (`expense`\|`income`), `categoryId` → categories (restrict), `amountMinor` (> 0), `note` (nullable), `frequency` (`daily`\|`weekly`\|`monthly`\|`yearly`), `interval` (int ≥ 1), `startDate`, `endDate` (nullable, inclusive), `nextDate` (nullable: the next occurrence not yet turned into an entry, NULL once ended), `pausedAt` (nullable), `createdAt`; index on `userId` |
| `tags` | `id`, `userId` → users (cascade), `name`, `createdAt`; unique (`userId`, `lower(name)`) |
| `transaction_tags` | `transactionId` → transactions (cascade), `tagId` → tags (cascade); primary key (both); index on `tagId` |
| `exchange_rates` | the provider's rates, shared by every user (no `userId`): `base` (`EUR`), `quote`, `rateDate` (`YYYY-MM-DD`, the publication day), `rate` (`numeric`, units of `quote` per 1 `base`, > 0), `fetchedAt`; primary key (`base`, `quote`, `rateDate`). Migration `0005_exchange-rates` |
| `exchange_rate_days` | every calendar day the provider has been asked about: `base`, `date`, `fetchedAt`; primary key (`base`, `date`). Tells a weekend or holiday (no rows in `exchange_rates`) from a day not fetched yet |
| `manual_exchange_rates` | the user's own rates: `id`, `userId` → users (cascade), `currency`, `base`, `effectiveDate`, `rate` (`numeric` > 0: 1 `currency` = `rate` `base`), `createdAt`; unique (`userId`, `currency`, `effectiveDate`); CHECK `currency` ≠ `base`, both 3 letters |

Migration `0007_budgets-recurring-tags` adds `budgets`, `recurring_transactions`, `tags`, `transaction_tags`,
`categories.color` and `transactions.recurring_id` in one step (written by the planner before the features were built,
so that parallel branches did not each generate a migration). Account deletion removes tags, recurring rules and
budgets explicitly, before the wallets and categories they point at.

## Auth

- **User ID + password.** Every account has a user ID (`username`) that the user chooses at registration and signs
  in with. Email, first name and surname are all **optional**. Open registration at `/register`, sign-in at
  `/login`, sign-out action in the app shell.
  - User ID rules: 3–32 characters from `a–z`, `0–9`, `.`, `_`, `-`; must start with a letter or digit; compared
    and stored lowercased (so `Alex` and `alex` are the same account); never contains `@`, which is what keeps it
    distinguishable from an email. Unique.
  - Email, when given: valid (a NUL character is not), at most 320 characters (`EMAIL_MAX`), stored lowercased, unique
    among accounts that have one. An empty field means "no email" (stored as NULL, never as an empty string).
  - Password: 8–1024 characters (`MIN_PASSWORD_LENGTH`, `MAX_PASSWORD_LENGTH` in `src/lib/constants.ts`), at
    registration, on a change and in `scripts/reset-password.mjs`; over the maximum → "Use at most 1024 characters."
  - First name / surname, when given: brought to what Postgres can hold (`storableText`), trimmed, at most 80 characters
    each; empty → NULL.
  - **Sign-in takes one identifier field, "User ID or email"**: a value containing `@` is looked up as an email,
    anything else as a user ID. Both are case-insensitive. 
  - Display name everywhere (shell, greeting): first name + surname when either is set, otherwise the user ID. The
    shell's secondary line shows the user ID (and the email when there is one).
  - As built: the rules live in `src/lib/user-id.ts` (client-safe: `USER_ID_RE`, `USER_ID_HINT`, `NAME_MAX`,
    `normalizeUserId`, `userIdProblem`, `displayName`). Lookups compare `lower(username)` / `lower(email)`, so an
    email stored in mixed case would still be found and still block a duplicate; the unique indexes are on those
    same expressions, so the lookups are index scans and a case-only duplicate is refused by the database too. A user ID problem
    is reported in this order: empty, contains `@`, too short, too long, bad first character, other characters.
    The account menu (top bar, after the redesign; the old sidebar until then): display name, then the user ID
    (when it differs from the display name), then the email (when there is one), one per line, then Sign out. Long
    values truncate with an ellipsis and a tooltip; between them and Sign out, an **Account settings** link to
    `/account`.
- **Time zone.** An account may have an IANA time zone (`users.time_zone`). It decides what **"today"** is for that
  user everywhere (see "Today" below), and it dates Spendee's UTC timestamps on import (Import / export → Spendee).
  Valid means: `Intl.DateTimeFormat` accepts it and its canonical
  name (`resolvedOptions().timeZone`) is in `Intl.supportedValuesOf("timeZone")` or is `UTC` — offsets such as
  `+02:00` and `Etc/GMT+5` are refused; at most 100 characters; stored in the canonical spelling (`europe/bucharest`
  → `Europe/Bucharest`, `Etc/UTC` → `UTC`). It is set automatically: the `/register` and `/login` forms post a
  hidden `timeZone` (the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone`, filled after hydration by
  `BrowserTimeZoneInput` in `src/app/(auth)/browser-time-zone-input.tsx`; absent without JavaScript). Registration
  stores it; a **successful** sign-in stores it only when the account has none yet (`update … where time_zone is
  null`), so it never overrides a zone chosen on `/account`. An invalid or absent value is ignored (no error; the
  zone stays NULL). On `/account` it can be chosen or cleared without the password. A stored zone the runtime no
  longer recognises counts as not set.
  - As built: `src/lib/time-zone.ts` (`canonicalTimeZone(value): string | null`, `listTimeZones()`,
    `groupedTimeZones()` for the select); services `adoptTimeZoneIfUnset(userId, browserTimeZone): Promise<boolean>`
    and `getUserTimeZone(userId, conn?): Promise<string | null>`; `registerUser` takes `timeZone?`; `UserView` has
    `timeZone`; `CurrentUser` has `timeZone` too (canonical, or null when unset or unknown to the runtime; read in
    the same query as the session, so no extra round trip).
- **Today.** Everything a signed-in user sees as "today" is the date **in the account's time zone**: the default date
  of the entry and transfer forms and their Today / Yesterday pills, the current month (Overview, Transactions,
  Categories, Wallets, a wallet page; the month switchers' upper bound and "This month"), "spent so far", the pace and
  no-spend-day insights (day N), future-day shading in the charts and the day strip, the "Today" / "Yesterday" day
  headers, the date picker's today marker and its "Today" button, the month grid's current month, a wallet's
  projected days, the default "From" of a manual rate, and the date in the export file names. Without a zone (or with
  one the runtime does not know) it is the **server's local date** (a container runs in UTC unless `TZ` is set).
  - As built: `todayInZone(timeZone, now?)` in `src/lib/dates.ts` (`dateInTimeZone` through `Intl`; falls back to
    `todayISO()`, the server's local date); request code calls `todayInZone(user.timeZone)` once and passes the date
    on. Services never pick today themselves on a request path: `getDashboard` requires `month`, `getMonthInsights`
    and `getWalletMonth` require `today`, `monthDayN(month, today)` and the `list-params.ts` helpers require
    `thisMonth`. Client components never read the clock for it during a render: `EntryForm`, `DatePicker` /
    `CalendarPanel` take `today`, `MonthGrid` takes `thisMonth` (the `MonthSwitcher` passes its `maxMonth`), each from
    the page that renders them (a page's props are rendered fresh on every navigation; a layout's are not).
    **A form left open past midnight** (a phone brings an app back as it was left) goes on to the new day:
    `useToday(today, timeZone, onNewDay?)` (`components/ui/use-today.ts`; used by `EntryForm` and, for the rows of a
    list, by `InlineEditProvider`, which get the account's `timeZone` too) reads the clock every minute and when the page
    is taken up again, and returns the later day. It does nothing for an account without a zone, or when the device was
    on another day than the server to begin with. Charts, day headers and the like wait for the next page load.
    Left on the server's clock on purpose: the demo seed (`seedDemoData`, a script). The exchange-rate provider's "is
    this day final / capped at today" logic (`getDailyRates`, `getProviderCurrencies`) is about the provider's days, not
    the user's: UTC dates.
- **Profile (`/account`).** The user ID, email (add, change, remove) and first name / surname can be changed with
  the registration rules above. Changing the user ID or the email (an email added, changed or removed) needs the
  current password; the names alone do not. A change of letter case only is no change (values are stored
  lowercased). Order of checks: formats (VALIDATION on the field), conflicts with *other* accounts (CONFLICT on
  `username` / `email`, the registration messages), then the current password (VALIDATION on `currentPassword`:
  "Enter your current password to change your user ID or email." when empty, "That is not your current
  password." when wrong). Sessions stay valid (they reference the numeric id); the account menu updates on every
  page (`revalidatePath("/", "layout")`).
  - Service: `updateProfile(userId, { username, email?, firstName?, lastName?, timeZone?, currentPassword? }): Promise<UserView>`
    — the whole profile, empty optional fields become NULL, except `timeZone`: undefined leaves it unchanged, `""` /
    null clear it, an invalid zone is VALIDATION on `timeZone` ("Choose a time zone from the list."); no password
    needed for it; NOT_FOUND for an unknown user; a unique violation from a
    lost race is mapped to the field by `userConflictFromError(err)` (shared with `registerUser`, keyed on the index
    names `USERNAME_UNIQUE_INDEX` / `EMAIL_UNIQUE_INDEX` exported by `src/db/schema.ts`).
    `profileChangeChecksPassword(userId, input): Promise<boolean>` says whether `updateProfile` would verify the
    password (one was given and the user ID or email changes, the same rule; false for input it would refuse first
    and for an unknown user): the action applies the password limit only then.
  - Action: `updateProfileAction` (`requireUser()`, zod shape, service, `serviceErrorState`); never echoes the
    password; success returns `{ ok: true, message: "Profile saved.", values: <saved values> }` and the form is keyed
    on the result.
- **Devices (`/account`).** Lists the user's active (unexpired) sessions, the current one first and marked "This
  device", then the most recently used: a label from the user agent (`deviceLabel` in `src/lib/user-agent.ts`: a
  few substring checks, no dependency — "Firefox on macOS", "Safari on iPhone", the browser alone when the system
  is not recognised, "Unknown browser" when the browser is not), "Signed in <date, time>" and "Last active <date,
  time>" (en-GB, 24-hour, in the account's time zone, UTC when it has none). Every other session has a ghost
  "Sign out" (one form each, hidden `sessionId`; success "Signed out that device.", a session that is gone, the
  current one or another user's: "That device is no longer signed in."). Below the list, how many others there are
  and the "Sign out other devices" button that deletes every session of the user except the current one ("Signed
  out N other session(s)." / "No other devices were signed in.").
  - Services (`src/server/users.ts`): `listSessions(userId, currentTokenHash, now?): Promise<SessionView[]>`
    (`SessionView = { id, userAgent, createdAt, lastUsedAt, current }`, never the token hash);
    `signOutSession(userId, sessionId, keepTokenHash): Promise<void>` (deletes only a session of that user other
    than `keepTokenHash`; NOT_FOUND otherwise, also for an id a Postgres integer cannot hold); `signOutOtherSessions(userId, keepTokenHash): Promise<number>`
    (`keepTokenHash: string | null`, null = all). Actions: `signOutSessionAction`, `signOutOtherDevicesAction()`.
  - **Recording:** `createSession` stores the request's `User-Agent` (`storedUserAgent`). `getCurrentUser` marks
    the session used when its `lastUsedAt` is at least `SESSION_TOUCH_INTERVAL_MS` (5 minutes) old
    (`sessionTouchDue`, then `touchSession(sessionId, now?)`, whose UPDATE repeats the condition so concurrent
    requests write once), so most requests write nothing.
  - **Expired sessions are cleaned up:** `createSession` deletes the user's expired sessions before adding the new
    one, and every successful sign-in also runs one global `delete from sessions where expires_at <= now()`
    (`deleteExpiredSessions(userId?)`). A session found expired when its cookie is presented is deleted as before.
- **Deleting the account (`/account`, "Delete account").** Needs the current password and the user ID typed out
  (any letter case). Suggests downloading a backup first (link to `/api/export/backup`). Deletes the user and all
  their data in one DB transaction, children first (entries, transfers, wallets, wallet groups, categories,
  sessions, then the user row), so the `restrict` foreign keys never see a half-deleted account. Before that it locks the
  account's row as an import does (`lockAccount`), then the categories, then the account's row `FOR UPDATE`: the order in
  which imports and saves lock them, so what is being saved finishes first, nothing new starts, and deleting does not
  deadlock with either (each deadlock costs a second). Then the session cookies are cleared and the browser goes to
  `/login?deleted=1`, which shows "Your account and all its data were deleted."
  - Service: `deleteAccount(userId, { currentPassword, confirmUsername }): Promise<void>` — the password is checked
    first (VALIDATION on `currentPassword`; unknown user looks the same), then the confirmation (VALIDATION on
    `confirmUsername`, "Type your user ID, <id>, to confirm.").
  - Action: `deleteAccountAction` (zod: both required), `clearSessionCookie()` from `src/lib/auth.ts`, then
    `redirect("/login?deleted=1")` outside the `try`.
- **Rate limiting (`src/lib/rate-limit.ts`).** In memory, **per process** (deliberate: the shipped deployment runs
  one app container): counts reset on restart and are not shared between several app containers. A key's 15-minute window starts at its first
  failure; once it holds the limit of failures the key is refused until the window ends.
  - Sign-in: 5 failures per identifier (trimmed, lowercased — so it applies equally to unknown identifiers) and 30
    per client address, taken from `X-Forwarded-For` as `TRUST_PROXY` says (`trustProxy()` in `src/lib/config.ts`,
    `clientAddress(forwardedFor, trust)`): unset / `false` → the header is ignored and there is no address (Next.js
    gives a Server Action no socket address, and only fills the header with it when a client sent none, so without
    a trusted proxy a value cannot be told from a forged one); `true` → the first hop; `N` → the Nth hop from the
    right, and no address when the header has fewer hops. No address → only the identifier limit. A refused attempt does not check the password and
    answers "Too many sign-in attempts. Try again in N minutes." (N rounded up), whether or not the account exists.
    A successful sign-in resets the identifier's counter (not the address's). An attempt is counted as a failure
    before its password check, in the same synchronous step as the lockout test, so parallel attempts cannot all be
    checked (`RateLimiter.recordFailure` first); a success takes it back (`reset` on the identifier, `undoFailure`
    on the address), as does a check that ends with an error instead of an answer.
  - `/account`: the current-password checks of the password change, the profile change and the deletion share one
    counter per signed-in user (5 failures / 15 minutes, "Too many password attempts. Try again in N minutes.").
    Only a wrong password counts (`isWrongPasswordError`); a missing one does not. The attempt is counted before the
    check and taken back (`undoFailure`) when it ends any other way than with a wrong password, so parallel attempts
    cannot all be checked. A names-only profile change checks no password and is never refused, even with text in
    the password field (`profileChangeChecksPassword`); it neither counts nor clears the count.
  - The memory is bounded: at 10 000 keys expired entries are pruned, then the oldest.
- **Forgotten password.** There is no email-based reset. `/login` says "Forgot your password? Ask the administrator
  of this server to reset it." The administrator runs `scripts/reset-password.mjs <user ID or email>` (in the
  container: `docker compose exec expenses-tracker node scripts/reset-password.mjs <user>`; `docs/SELF-HOSTING.md`): plain ESM
  JavaScript using `pg` and `node:crypto` scrypt in exactly the `src/lib/password.ts` format. It sets a random
  20-character password and prints it, or with `--stdin` reads one (at least 8 characters, one trailing newline
  dropped), and deletes all of that user's sessions, in one transaction. The identifier is looked up like the
  sign-in field. `DATABASE_URL` is required; outside `NODE_ENV=production` it refuses the development default
  database (`expenses` on port 5433, on any host). Shipped in the image (`/app/scripts/`, copied by the Dockerfile and
  traced by `outputFileTracingIncludes`); `pg` comes from the standalone output. In development:
  `DATABASE_URL=<url> npm run user:reset-password -- <user>` or `make reset-password ID=<user>` (demo database).
- **Changing the password (`/account`).** A signed-in user changes their password by giving the current one and
  the new one twice. Rules: the current password must verify (else VALIDATION on `currentPassword`, "That is not
  your current password."); the new one has at least 8 characters (VALIDATION on `newPassword`); the confirmation
  must equal the new one (checked by the action's zod schema, error on `confirmPassword`, "The passwords do not
  match."). The new password may equal the old one (no check). On success the password hash is replaced and
  **every other session of that user is deleted** in the same DB transaction; the session making the change stays
  signed in. A sign-in whose password was checked just before the change gets no session (`ifPasswordHash`, below) and
  the answer for a wrong password; the same after a reset by the administrator. Other users' sessions are never touched.
  - Service: `changePassword(userId, { currentPassword, newPassword }, { keepSessionTokenHash }): Promise<void>` in
    `src/server/users.ts` (`keepSessionTokenHash: string | null`; null deletes all of the user's sessions). An
    unknown `userId` behaves like a wrong current password. The current password is verified before anything is
    written.
  - `src/lib/auth.ts` adds `currentSessionTokenHash(): Promise<string | null>` (sha256 of the token of the session in
    use, or null).
  - Action: `changePasswordAction` in `src/app/(app)/account/actions.ts` — `requireUser()`, zod shape (all three
    fields strings; `newPassword` min 8; refine confirmation), call the service, `serviceErrorState`. Never echoes a
    password back in `values`. Success returns `{ ok: true, message: "Password changed. Your other devices were
    signed out." }`; the form is keyed on the result so its fields clear.
  - Inputs: `currentPassword` (`autocomplete="current-password"`), `newPassword` and `confirmPassword`
    (`autocomplete="new-password"`, `minLength` 8). A hidden `username` input with `autocomplete="username"` and the
    user ID as value lets password managers attach the new password to the right account.
- **Migrations (`drizzle/`, `src/db/index.ts`).** The database is PostgreSQL only. The SQLite-era migrations
  (`0000_init`, `0001_user_ids`, `0002_wallet_groups`) were deleted and replaced by one fresh Postgres `0000_*`
  generated by `drizzle-kit`; there is no data migration from SQLite (see "Moving from SQLite" in
  `docs/SELF-HOSTING.md`). `getDb()` applies pending migrations once per process through drizzle's node-postgres
  migrator; Postgres DDL is transactional, so a failing migration rolls back and the app does not start, and foreign
  keys are always enforced (no pragmas, no `foreign_key_check`, no copy of the database before migrating). Before
  migrating, `createDatabase` compares `drizzle/meta/_journal.json` with `drizzle.__drizzle_migrations` (read-only,
  `migrationStatus`) and logs the pending tags (`migrationNotice`): on an empty database a plain `[db] Empty
  database: applying N migration(s): …` line, on a database that already has migrations a `console.warn`
  `[db] WARNING: applying N pending migration(s) to the existing database: …` pointing at the backup docs. Take a
  backup (`docker compose run --rm backup`, or `pg_dump`) before upgrading. A migration that rewrites data still needs reading by hand before it ships.
  `0002_lower-unique-users` drops the plain unique constraints `users_username_unique` / `users_email_unique` and
  creates the `lower(...)` unique indexes (no data rewritten; it would fail, and roll back, only on a database
  holding two user IDs or emails that differ in case alone, which the app never writes).
- Passwords hashed with `node:crypto` scrypt (random salt, timing-safe compare). Min length 8.
- DB-backed sessions: random 32-byte token in an `httpOnly`, `sameSite=lax` cookie (30-day expiry) whose `secure`
  flag follows `COOKIE_SECURE` (see Deployment; logic in `src/lib/config.ts`); only its sha256 is stored.
- The session cookie is `et_session` when it is `Secure` and `et_session_http` when it is not. A browser that holds a
  `Secure` cookie refuses a plain one of the same name from the same host, so with one name whoever was signed in on
  `https://nas` could not stay signed in on `http://nas:3000`. Each address has its own session. A request over HTTPS
  carries both cookies: `et_session` is read first and is the session in use ("This device"). A plain `et_session`, from
  before there were two names, is read as well; the next sign-in over plain HTTP removes it. Signing out deletes the
  sessions of all the cookies the request carries and clears both cookies. Over plain HTTP the browser does not send the
  `Secure` one, so the session of the HTTPS address stays.
- `ALLOW_REGISTRATION=false` (`isRegistrationAllowed()` in `src/lib/config.ts`): `/register` renders a "Registration
  is disabled" card, `registerAction` returns an error without creating anything, `/login` hides the sign-up link.
- `src/lib/auth.ts` exposes `getCurrentUser(): Promise<CurrentUser | null>` (React `cache`, per request),
  `requireUser(): Promise<CurrentUser>` (redirects to `/login`; both mark the session used, see "Devices", and
  create the user's due repeating entries first, see "Recurring entries" → "The hook"),
  `createSession(userId, { ifPasswordHash? }): Promise<boolean>` (stores the user agent; with `ifPasswordHash`, the hash
  the password was checked against, it is false and nothing happens when the account has another one by now: it reads the
  row `FOR SHARE` in the transaction that inserts the session, so a password change comes either before it or after it,
  and then deletes the session; an import holds that row too, so signing in to the same account waits until it is
  written), `destroySession()`,
  `redirectIfSignedIn()`, `clearSessionCookie()` (both cookies, after an account deletion); `CurrentUser = { id: number; username: string; email: string | null; firstName: string | null; lastName: string | null; displayName: string; timeZone: string | null }` ("today" for the user is `todayInZone(user.timeZone)`, see Auth → "Today")`.
  The `(app)` layout calls `requireUser()`; every Server Action calls it too (layouts don't protect actions).
  Signed-in users visiting `/login` or `/register` are redirected to `/`.
- Password hashing lives in `src/lib/password.ts` (`hashPassword`, `verifyPassword`); user creation/login in
  `src/server/users.ts`: `registerUser({ username, password, email?, firstName?, lastName? }): Promise<UserView>`
  (user + default categories in one DB transaction; CONFLICT on `username` or `email` if taken) and
  `authenticateUser(identifier, password): Promise<(UserView & { passwordHash }) | null>` (identifier = user ID or
  email; `passwordHash` is the one the password was checked against, for `createSession`).
  `UserView` has the same shape as `CurrentUser`; `toUserView(row)` builds it. Uniqueness is checked before
  hashing and again inside the insert's transaction; a unique-index error from a lost race is mapped to the right
  field. Inputs are named `username`, `password`, `email`, `firstName`, `lastName`; the action passes empty optional
  fields through and the service turns them into NULL.
  Sign-out is `signOutAction` in `src/app/(app)/actions.ts`.
- Login failures return one generic message ("Invalid user ID, email or password"), taking similar time whether
  or not the account exists (see "Rate limiting" for repeated failures). The login form field is named `identifier`; an empty or blank identifier never
  matches an account (also not one without email), nor does one with a NUL character (not looked up: Postgres would
  refuse the query). An identifier longer than `SIGN_IN_IDENTIFIER_MAX` (320, the
  longest email; `src/lib/user-id.ts`) or a password longer than `MAX_PASSWORD_LENGTH` gets the same generic message
  at once (the over-long identifier is not echoed back): it never becomes a rate-limiter key and is never hashed. On
  `/account`, a current password over the maximum is answered "That is not your current password." without a check.

## Layout

```
src/
  app/
    (auth)/login/        (auth)/register/          # public pages + their actions.ts
    (app)/layout.tsx  (app)/actions.ts              # requireUser + shell (nav, user menu, sign out action)
    (app)/page.tsx                                  # dashboard
    (app)/wallets/…      (app)/transactions/…       # feature routes, each with its own actions.ts
    (app)/categories/…                              # page + actions.ts + form-input.ts (pure parsing)
    (app)/data/                                     # /data import & export page + actions.ts (preview / run import)
  components/ui/                                    # primitives, barrel-exported from "@/components/ui"
  components/transaction-list.tsx                   # shared read-only list of TransactionView rows
  components/shell/  components/brand.tsx           # app shell pieces (top menu, account menu, group switcher, Add button, icons)
  lib/group-scope.ts  lib/group-cookie.ts           # the selected wallet group (cookie et_wallet_group); the cookie name is client-safe
  components/wallets/groups-card.tsx                # client: the "Groups" card of /wallets
  components/wallets/archived-groups.tsx  group-dot.tsx  lib/group-colors.ts  # archived groups section, colour dot, palette
  components/charts/                                # DayBars, RunningLine (redesign)
  components/dashboard/                             # Overview pieces: MonthChart, WalletsCard / LatestCard, MonthSwitcher
  lib/chart-scale.ts  lib/overview.ts               # pure chart scale + Overview helpers (cap rule, axis, pace wording)
  app/(app)/@modal/                                 # the dialog slot: the intercepted (.)transactions/new, a null page at every other route
  server/insights.ts                                # per-currency timelines and insight figures (redesign)
  server/reports.ts  lib/reports.ts  components/reports/  (app)/reports/   # the year and month views (see "Reports")
  server/exchange-rates.ts  server/manual-rates.ts  lib/fx.ts   # provider rates (DB cache), own rates, conversion maths
  (app)/rates/                                    # /rates: the user's own exchange rates (page, actions, forms)
  components/dashboard/conversion.tsx             # ConvertSwitch + ConversionNotes ("All in <currency>" controls)
  db/schema.ts  db/index.ts                         # schema, connection, auto-migrate
  lib/auth.ts  lib/money.ts  lib/currencies.ts  lib/dates.ts  lib/errors.ts
  lib/form.ts  lib/password.ts  lib/constants.ts  lib/cn.ts  lib/config.ts (env: ALLOW_REGISTRATION, COOKIE_SECURE)
  lib/user-id.ts                                    # user ID rules + displayName (client-safe)
  lib/text.ts                                       # storableText: text as Postgres can hold it (client-safe)
  lib/calendar.ts                                   # pure calendar helpers for the date / month pickers
  lib/csv.ts  lib/backup-format.ts  lib/context-format.ts  # pure import/export formats
  app/api/health/route.ts                           # GET /api/health
  app/api/export/{backup,transactions,context}/route.ts  # downloads (session required)
  components/data/import-panel.tsx                  # client: two-step import UI
  components/data/import-preview.tsx                # the preview card, problems and success banner (no state)
  components/data/copy-context-button.tsx           # client: "Copy to clipboard" for the wallets & categories export
  server/wallets.ts  server/wallet-groups.ts  server/categories.ts  server/transactions.ts  server/transfers.ts  server/dashboard.ts
  server/export.ts  server/import.ts
  server/budgets.ts  lib/budgets.ts                 # budgets: service + pure display helpers ("Budgets")
  components/categories/budget-meter.tsx  budget-form.tsx  components/dashboard/budgets-card.tsx
  components/ui/color-choice.tsx                    # colour radios of the group and category forms
  server/users.ts  server/_validate.ts (internal helpers)
  app/manifest.ts                                   # web app manifest (/manifest.webmanifest); icons in public/
scripts/seed.ts  scripts/generate-icons.mjs  tests/  drizzle/
```

`src/db/index.ts`: `getDb(): Promise<DB>` (a memoized promise on `globalThis`, so it survives HMR: connects, applies
pending migrations once, then resolves; concurrent first calls share it; a failed attempt clears it so the next call
retries), `createDatabase(url)` (async, for scripts), `setDb(db | undefined)` (tests), `describeDatabase(url)` (the URL with the password masked),
`DEFAULT_DEV_DATABASE_URL`, `type DB` (`PgDatabase<PgQueryResultHKT, typeof schema>`, so node-postgres and PGlite
both fit) and `type DBOrTx`. `DATABASE_URL` is a `postgres://` / `postgresql://` URL (required in production; the
development default is `postgres://expenses:expenses@localhost:5433/expenses`). The runtime driver is `pg`'s `Pool`
(max 10, `connectionTimeoutMillis` 10 000: a host that drops packets fails the connection, and so the first
`getDb()`, after 10 s instead of the OS TCP timeout; a request waiting for a free client gives up after the same 10 s). `db.transaction` runs its callback again, at most
five times in all, when it lost to an overlapping request with nothing written (`retryOverlaps`): Postgres cancelled it
to end a deadlock (40P01), or a foreign key's row was deleted or put to use after the service had checked it (23503, or 23001 from PostgreSQL 18 on).
The second run sees what the other request did, so it works or the service's own check answers. A callback must
therefore do database work only and start from nothing each time. Migrations folder: `MIGRATIONS_DIR` or `<cwd>/drizzle`; `next.config.ts` traces `drizzle/**` into
`.next/standalone`, so `node server.js` run from `.next/standalone` auto-migrates without extra copying. `src/db/test.ts` (not
imported by the app) holds `createTestDatabase()` (async; in-memory PGlite plus its migrator, for tests).

## Service layer (`src/server/*`, server-only, every function takes `userId` first)

Services validate input, enforce ownership and domain rules, and throw `ServiceError` (`src/lib/errors.ts`,
with `code: 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT'`, a user-presentable `message`, and an optional `field` naming
the form input it belongs to). Server Actions parse form data with zod, call a service, map `ServiceError` to a
returned form state, then `revalidatePath`/`redirect`.

**Services are async.** Every service function returns a `Promise` (node-postgres / PGlite are asynchronous), so
callers (pages, Server Actions, route handlers, `src/lib/auth.ts`, scripts, tests) `await` them, and `getDb()`
itself is awaited (`const db = await getDb();`). Inside `await db.transaction(async (tx) => …)` every statement is
awaited and only `tx` is used. Signatures elsewhere in this document are written as plain values for brevity; read
each as `Promise<…>`. Ids are `number`. Accessing another user's row
behaves exactly like a missing row: getters resolve `null`, mutations reject with `NOT_FOUND`.

`ServiceError.field` values used: `name`, `currency`, `initialBalance`, `walletId`, `groupId`, `kind`, `categoryId`, `amount`,
`receivedAmount`, `fromWalletId`, `toWalletId`, `date`, `note`, `from`, `to`, `month`, `year`, `username`, `email`,
`firstName`, `lastName`, `password`, `currentPassword`, `newPassword`, `confirmUsername`, `moveToCategoryId`,
`actualBalance`, `color`, `walletIds` (moving several wallets into a group), `today`, `balanceOn`, `frequency`, `interval`, `endDate`, `nextDate` (the last four:
repeating entries), `tags` (an entry's tag list), `tagId` (the tag filter), `min` / `max` (the /transactions amount
range), `ids`, `tagName` (bulk edit, below).
Name your form inputs the same so `serviceErrorState` lands errors on the right field.

### Server Action form state (copy this pattern — see `src/app/(auth)/register/actions.ts` + `register-form.tsx`)

```ts
// src/lib/form.ts
type FormState = { ok?: boolean; message?: string; fieldErrors?: Partial<Record<string, string>>; values?: Record<string, string> };
initialFormState: FormState                          // {}
formValues(formData, omit?: string[]): Record<string, string>   // raw values to echo back (omit secrets)
zodErrorState(zodError, values?): FormState           // first issue per field + generic message
serviceErrorState(err, values?): FormState            // ServiceError → field/message; any other error is re-thrown

// actions.ts
"use server";
export async function createThingAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const values = formValues(formData);
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return zodErrorState(parsed.error, values);
  try { createThing(user.id, parsed.data); } catch (err) { return serviceErrorState(err, values); }
  revalidatePath("/things");
  redirect("/things");                                 // outside the try: redirect() throws
}

// form.tsx ("use client")
const [state, formAction] = useActionDone(createThingAction, ["The thing", "added"]);   // "Answers that come late" below;
                                                                                        // signed out: useActionState
<form action={formAction}> <FormError message={state.message} />
  <Field id="amount" label="Amount" error={state.fieldErrors?.amount}>
    <Input id="amount" name="amount" defaultValue={state.values?.amount} error={state.fieldErrors?.amount} />
  </Field>
  <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
</form>
```

Amount inputs are strings: parse them in the action with `parseAmount(value, wallet.currency)` (look the wallet up
with `getWallet` to know the currency) and return a `fieldErrors.amount` when it yields `null`. React resets
uncontrolled forms after an action, hence `values` + `defaultValue`. For one-click actions (archive, delete) a plain
`<form action={boundAction}>` with `<SubmitButton>` is fine; ask for confirmation first (e.g. a client
`onSubmit={(e) => { if (!confirm("Delete?")) e.preventDefault(); }}`). An error on a field the form does not have (a
`walletId` bound to the action: "Wallet not found.") must be shown too: `ActionButton`, the group's Edit form and the
budget form show `state.message`, else that field error.

```ts
// wallets.ts
type WalletView = { id; groupId; groupName; groupPosition; groupArchived; name; currency; initialBalanceMinor;
                    transactionCount /* every entry, future-dated included */; archivedAt: Date | null; createdAt: Date }
type WalletWithBalance = WalletView & {
  balanceOn: string;          // YYYY-MM-DD the balance is at the end of
  balanceMinor;               // initial + every entry dated ≤ balanceOn, transfers included
  laterChangeMinor;           // net of the entries dated after balanceOn (0 if none): balance + it = the "projected" one
}
listWallets(userId, opts?: { includeArchived?: boolean; groupId?: number }): WalletView[]   // archived excluded by default; active first, then by name (case-insensitive)
listWallets(userId, opts: { …; balanceOn: string }): WalletWithBalance[]                     // with balances at the end of that day
getWallet(userId, walletId): WalletView | null                                 // archived wallets included
getWallet(userId, walletId, { balanceOn }): WalletWithBalance | null
//   There is no balance without `balanceOn` (the type has none), so a page has to choose the day: the user's today
//   (`todayInZone`) for a current balance. An invalid `balanceOn` → VALIDATION (field `balanceOn`).
createWallet(userId, { name, currency, initialBalanceMinor }): WalletView      // name trimmed 1–60 chars; currency upper-cased + validated; initial may be negative
updateWallet(userId, walletId, { name, initialBalanceMinor }): WalletView     // currency is immutable
archiveWallet(userId, walletId): WalletView / unarchiveWallet(userId, walletId): WalletView
deleteWallet(userId, walletId): void                                           // CONFLICT if it has transactions; the wallet row is
                                                                               // locked FOR UPDATE first, so an entry being added commits first and is seen

// reconcile.ts
BALANCE_ADJUSTMENT = "Balance adjustment"                                      // the category name (the entry has no note)
getWalletBalanceOn(userId, walletId, date, db?): number | null                 // initial + entries dated ≤ date; null if not owned
listWalletClosingBalances(userId, walletId, through): { initialBalanceMinor; closings: [date, closingMinor][] } | null
//   every date ≤ through that has entries, ascending, with the balance at its end (the reconcile form's live preview;
//   `balanceOnDate` in src/lib/reconcile.ts reads any day from it)
reconcileWallet(userId, walletId, { actualBalanceMinor, date }, { today }):
  { trackedBalanceMinor; actualBalanceMinor; differenceMinor; transaction: TransactionView | null; categoryCreated: boolean }
//   the rule under Domain rules → Reconciling. NOT_FOUND (no field) for a missing / another user's wallet; VALIDATION
//   (no field) for an archived wallet or group, field `actualBalance` (not a safe integer, its absolute value or the
//   difference above MAX_AMOUNT_MINOR),
//   field `date` (invalid, or after `today`: "Choose today or an earlier date."). One DB transaction: the account's row
//   is locked as for every change of a category (`lockAccount`), then the wallet row FOR UPDATE, the balance read, the category found or created (insert … on conflict do nothing, then
//   read; read FOR SHARE like createTransaction) and the entry inserted, so two submissions cannot both add it.

// categories.ts
type CategoryView = { id; name; kind: 'expense' | 'income'; archivedAt: Date | null; color: GroupColor | null }   // color: a GROUP_COLORS key; a stored value outside the palette reads as null
listCategories(userId, kind?, opts?: { includeArchived?: boolean }): CategoryView[]   // archived excluded by default; `sortCategories` (src/lib/category-order.ts): expense first, active before archived, then name lower-cased by code point, then id — sorted in JS, never SQL lower(name)
getCategory(userId, categoryId): CategoryView | null                           // archived included
seedDefaultCategories(userId, tx?)                                             // called inside registration's DB transaction; idempotent
DEFAULT_CATEGORIES: Record<'expense' | 'income', string[]>
type CategoryWithUsage = CategoryView & { transactionCount: number }
listCategoriesWithUsage(userId, opts?): CategoryWithMonthUsage[]               // archived included; same order as listCategories
createCategory(userId, { name, kind }): CategoryView                           // VALIDATION (field name | kind), CONFLICT (field name) on duplicate. Adding,
                                                                               // renaming, turning and removing one hold the account's row (`lockAccount`), as an
                                                                               // import does: one after the other, each with the others' changes in view
renameCategory(userId, categoryId, { name, color? }): CategoryView             // NOT_FOUND; same rules; changing only the letter case of its own name is allowed;
                                                                               // color omitted → unchanged, null / "" → none, outside GROUP_COLORS → VALIDATION (field color)
changeCategoryKind(userId, categoryId, { kind }): CategoryView & { budgetRemoved: boolean }   // NOT_FOUND; same kind → no-op; in use → CONFLICT (field kind);
                                                                               // expense → income removes the category's budget in the same DB transaction;
                                                                               // name taken in the new kind → CONFLICT (field kind); the category row is locked
                                                                               // FOR UPDATE, and whatever files entries under a category (createTransaction, a
                                                                               // removal's replacement, …) reads it FOR SHARE, so no entry slips in between
archiveCategory(userId, categoryId): CategoryView / unarchiveCategory(userId, categoryId): CategoryView   // NOT_FOUND; idempotent (first archive date kept)
deleteCategory(userId, categoryId, opts?: { moveToCategoryId?: number | null; moveToNewCategoryName?: string | null }):
  { movedTransactions: number; movedTo: CategoryView | null }
// deleteCategory: NOT_FOUND if not owned. The category row is locked FOR UPDATE first (as for a kind change), so an
// entry being filed under it commits first and counts as use. Unused → deleted (both options ignored, nothing created). In use:
// - moveToNewCategoryName (a string; wins over moveToCategoryId) → a new category of the same kind, same name rules
//   as createCategory, errors on field moveToNewCategoryName (VALIDATION, or CONFLICT when the name is taken —
//   including by the category being removed);
// - else moveToCategoryId → a different, owned, active category of the same kind, else VALIDATION (field
//   moveToCategoryId; an archived one: "… is archived. Choose an active category, or unarchive it first.");
// - neither → CONFLICT naming the transaction count, field moveToCategoryId — or moveToNewCategoryName when no other
//   active category of that kind exists (the message suggests a new category or archiving).
// Creating the new category, re-pointing the transactions and the delete happen in one DB transaction.

// transactions.ts
type TransactionView = {
  id; kind: 'expense' | 'income' | 'transfer_out' | 'transfer_in';
  walletId; walletName; currency;
  categoryId: number | null; categoryName: string | null;
  categoryColor: GroupColor | null   // the category's colour (same query), the dot before its name in the day lists
  amountMinor: number;            // always positive
  signedAmountMinor: number;      // negative for expense / transfer_out
  date: string; note: string | null;
  transferId: number | null;
  counterparty: { walletId; walletName; currency; amountMinor } | null   // the other leg, for transfers
  tags: string[]                  // the entry's tag names, by name ignoring case; [] for transfer legs (see "Tags")
}
type TransactionFilters = { walletId?; groupId?; kind?: 'expense' | 'income' | 'transfer'; categoryId?; categoryIds?: number[];
  tagId?; tagIds?: number[]; minAmount?: string; maxAmount?: string; month?; from?: string; to?: string; q?: string;
  limit?: number; offset?: number }
//   categoryId and categoryIds are merged: an entry matches when its category is any of them (same for tagId / tagIds:
//   it carries any of them); at most 100 ids each, a malformed one → VALIDATION (field categoryId / tagId); another
//   user's id matches nothing. minAmount / maxAmount: inclusive bounds in major units as typed ("12.50", "12,5"),
//   compared with each entry in its own wallet's currency (amount_minor against the bound scaled by that currency's
//   decimals, rounded inwards; nothing converted; src/lib/amount-filter.ts, src/server/_filters.ts); invalid, negative,
//   more than 3 decimals, or a maximum below the minimum → VALIDATION (field min / max). Different filters combine with AND.
type TransactionInput = { walletId; kind: 'expense' | 'income'; categoryId; amountMinor; date; note?: string | null; tags?: string[] }
//   tags: replaces the entry's whole set in its DB transaction (create: omitted = none; update: omitted = unchanged)
listTransactions(userId, filters?): { items: TransactionView[]; total: number }   // date desc, id desc; default limit 50, clamped to 1..200
//   kind 'transfer' matches both legs; from/to inclusive (malformed → VALIDATION); q = case-insensitive substring of the note,
//   the category name or one of the entry's tag names (transfer legs carry a copy of the transfer note and have neither of
//   the others, so they match on the note), after the same `storableText` as those texts; total = count of all matches ignoring limit/offset
getTransaction(userId, id): TransactionView | null                                 // includes transfer legs (use transferId to route to the transfer editor)
createTransaction(userId, TransactionInput): TransactionView
updateTransaction(userId, id, TransactionInput): TransactionView   // rejects transfer legs (VALIDATION)
//   the view both return (and those of createTransfer / updateTransfer) is read in the DB transaction that wrote it, so
//   it is what was saved also when another request deletes the row right after
deleteTransaction(userId, id): void                                // rejects transfer legs (VALIDATION)
// Rules: wallet owned (NOT_FOUND) and not archived, nor in an archived group (VALIDATION: "This wallet is archived." /
// "This wallet is in the archived group “X”. Unarchive the group first.") — except that an existing transaction may stay
// on the wallet it already belongs to when edited (`closedWalletMessage` in wallets.ts); category owned (NOT_FOUND) with kind === transaction kind
// (VALIDATION, field categoryId) and not archived (VALIDATION, field categoryId) — except that an existing
// transaction may keep the archived category it already has when edited; amountMinor safe integer > 0 and ≤ MAX_AMOUNT_MINOR; valid date; note trimmed, ≤ 500 chars, '' → null.

// transfers.ts
type TransferView = { id; date; note; from: { walletId; walletName; currency; amountMinor }; to: { walletId; walletName; currency; amountMinor } }
type TransferInput = { fromWalletId; toWalletId; amountMinor; receivedAmountMinor?: number | null; date; note?: string | null }
getTransfer(userId, transferId): TransferView | null
createTransfer(userId, TransferInput): TransferView
updateTransfer(userId, transferId, TransferInput): TransferView     // rewrites the transfer row and both legs atomically
deleteTransfer(userId, transferId): void                            // removes the transfer and both legs
// Rules: from ≠ to (VALIDATION, field toWalletId); both wallets owned (NOT_FOUND, field fromWalletId/toWalletId) and not
// archived — except a wallet the transfer already used (on either side) when editing; same currency ⇒ received = sent
// (receivedAmountMinor ignored); different currency ⇒ receivedAmountMinor required and > 0 (field receivedAmount).

// bulk.ts (bulk edit on /transactions; each call one DB transaction, all or nothing, target rows locked FOR UPDATE)
type BulkTarget = { ids: number[] } | { filters: TransactionFilters }   // ticked rows, or the list's filters re-evaluated
type BulkSelection = { entries; transfers }      // expenses / income, and transfers (each once, whichever legs matched)
MAX_BULK_ENTRIES = 2000                          // rows (entries and legs) one call may touch; more → VALIDATION (no field)
                                                 // "That is 2,345 entries; one change can touch at most 2,000. …" and nothing changes
previewBulk(userId, target): BulkSelection       // what the target is now (the delete confirmation)
bulkDelete(userId, target, opts?: { expected?: BulkSelection }): BulkSelection
//   deletes the entries and, for every selected leg, its whole transfer (both legs); a target that no longer matches
//   `expected` → CONFLICT, nothing deleted
bulkSetCategory(userId, target, categoryId): { category; changed; unchanged; skippedOtherKind; skippedTransfers }
//   only entries of the category's kind move; category owned (NOT_FOUND) and not archived (VALIDATION), field categoryId;
//   no entry of that kind in the target → VALIDATION (categoryId)
bulkAddTag(userId, target, tagName): { tag: { id | null; name }; added; already; skippedAtLimit; skippedTransfers }
//   name cleaned like any tag (VALIDATION, field tagName), matched ignoring case or created (only when an entry gets it);
//   entries at 10 tags skipped and counted; no expense / income in the target → VALIDATION (tagName)
bulkRemoveTag(userId, target, tagId): { tag; removed; notTagged; skippedTransfers }   // tag owned (NOT_FOUND, field tagId); the tag stays
// Common: ids empty or malformed → VALIDATION (field ids); another user's ids behave like missing ones; nothing matched
// → NOT_FOUND.

// dashboard.ts
getDashboard(userId, opts: { month: string /* YYYY-MM, required (the caller's current month); invalid → VALIDATION */;
                              balanceOn: string /* YYYY-MM-DD, required: today for the current month, else the month's last day */;
                              groupId?: number }): {
  month: string;
  wallets: WalletWithBalance[];                                              // active only, balances at the end of balanceOn
  totalsByCurrency: { currency; balanceMinor; incomeMinor; expenseMinor }[]; // one row per currency of an active wallet, sorted by code;
                                                                             // balance = the sum of those wallets' balances at balanceOn;
                                                                             // income/expense for the month on active wallets, transfers excluded
  expenseByCategory: { currency; categoryId; categoryName; amountMinor }[];  // for the month on active wallets, largest first
  recent: TransactionView[];                                                 // latest 8, all wallets (archived included)
}

// insights.ts (redesign) — every figure is for ONE currency; nothing is converted, except with the optional
// `convert: Conversion` (`{ rates: DailyRates | null; manual?: ManualRate[] }`, from `getConversion`) of
// getMonthTimeline / getMonthInsights / getCategoryMonthAmounts ("All in <currency>"; see Overview → Converted view).
// "Expense" / "income" mean
// transactions of those kinds (transfers excluded) on all wallets of that currency, archived included, unless a
// walletId narrows it. Day N = today's day for the current month (`today`: the user's, `todayInZone`), the month's last day for a
// past month, 0 for a future month (empty arrays / zeros, no error). An invalid `month` → VALIDATION (field `month`);
// a `currency` that is not a valid uppercase ISO code → VALIDATION (field `currency`); a valid currency the user
// holds no wallet in just gives zeros.
pickDefaultCurrency(userId, month): string | null
//   the currency with the most expense + income entries in the month (archived wallets included, so it can be a
//   currency held only in archived wallets — the currency switch must show the current value even then); tie or
//   none → the currency of the active wallet with the most transactions overall (then by code); no active wallets
//   → null. A `?currency=` the user has no wallet in is ignored (falls back to this).
listUserCurrencies(userId): string[]                                         // currencies of active wallets, by code
                                                                             // (a wallet in an archived group is not active)
getMonthTimeline(userId, { month; currency; walletId?; groupId?; categoryId?; tagId?; categoryIds?; tagIds?;
                           minAmount?; maxAmount?; convert? }): {          // the /transactions filters that narrow the strip;
                                                                            // walletId/categoryId not a positive
                                                                            // integer → VALIDATION; another user's → zeros
  days: { date; expenseMinor; incomeMinor }[];   // every calendar day of the month, zeros included
  previousCumulativeMinor: number[];             // running expense total per day of the previous month (index 0 = day 1),
                                                 // one entry per day of that month
  largestDay: { date; amountMinor; label } | null // the month's biggest expense day (earliest on a tie; the whole month,
                                                 // not only days 1..N) and its largest entry's note, else its category
}
getMonthInsights(userId, { month; currency; today }): {   // today: YYYY-MM-DD, the user's (todayInZone), decides N
  incomeMinor; expenseMinor; netMinor;          // the whole month (future-dated entries included)
  topCategory: { categoryId; categoryName; amountMinor; sharePercent } | null;   // largest expense category; ties by
                                                // pickTopCategory (lower-cased name by code units, then id — one rule
                                                // for both views, in JS); sharePercent rounded to a whole percent;
                                                // null without expenses
  pace: { day: number; thisMonthMinor; previousMonthMinor };   // day = N; cumulative expenses through day N vs through
                                                              // min(N, previous month's length) of the previous month
  noSpendDays: { days; outOf; previousDays; previousOutOf };   // days 1..N with no expense in this currency (outOf = N);
                                                              // previous* = the same over the whole previous month
}
getWalletMonth(userId, walletId, month, { today }): {          // null when the wallet is not the user's (archived works);
                                                               // today: the user's (todayInZone), required
  openingMinor;                     // balance at the start of the month: initial + every entry dated before it
  inMinor; outMinor;                // the whole month, transfers included (each leg in its own wallet's amount)
  entryCount; totalEntryCount;      // entries this month / ever
  days: { date; inMinor; outMinor; closingMinor }[]   // days 1..N; closingMinor = balance after that day
  projectedDays: { date; inMinor; outMinor; closingMinor }[]   // days N+1..month end (empty for a past month), the
                                    // balance carried on through future-dated entries; not drawn by the charts
} | null
getCategoryMonthAmounts(userId, { month; currency; groupId?; convert? }): { amounts: Map<categoryId, number>; missingCurrencies: string[] }
//   expense + income per category in the month (archived wallets included); with convert every currency converted
//   per category, date and currency at that date's rate, without it only wallets in `currency` (/categories)
// exchange-rates.ts (provider rates, in the database; see "Exchange rates")
getDailyRates(from, to, now?): DailyRates | null      // + `unanswered`: the weekdays without rates it could not ask about now
getConversion(userId, from, to, now?): Conversion     // getDailyRates + the user's manual rates
getProviderCurrencies(now?): { date; currencies: Set<string> } | null   // the latest stored day's quotes + EUR
// manual-rates.ts
type ManualRateView = { id; currency; base; effectiveDate; rate: string /* exact decimal */ }
listManualRates(userId): ManualRateView[]             // by currency, newest effective date first
manualRatesFor(userId): ManualRate[]                  // the same as numbers, for Conversion.manual
setManualRate(userId, { currency, base, effectiveDate, rate }): ManualRateView
//   currency: a held currency (archived wallets included), not EUR (field currency); base: EUR or another held
//   currency, ≠ currency (field base); effectiveDate valid (field effectiveDate); rate a positive decimal, up to 12
//   digits each side, decimal comma allowed (`parseRateInput`, field rate). Upsert on (user, currency, date)
deleteManualRate(userId, id): ManualRateView          // the rate removed; NOT_FOUND for a missing or another user's
// transactions.ts additions
listDayTotals(userId, filters: TransactionFilters, dates: string[]): { date; currency; netMinor }[]
//   net per (date, currency) over ALL matches of the filters on those dates (limit/offset ignored); transfer legs count
//   as money out / in of their own wallet; only pairs with entries, by date desc then currency; malformed dates ignored
// TransactionFilters gains `month?: 'YYYY-MM'`: the month's first to last day, unless `from` or `to` is given (then
// the month is ignored, but still validated: invalid → VALIDATION, field `month`). It applies to the CSV export too.
// categories.ts change
type CategoryWithMonthUsage = CategoryWithUsage & { scopeCount: number; monthCount: number; monthAmountMinor: number }
listCategoriesWithUsage(userId, opts?: { month?: string; currency?: string; groupId?: number }): CategoryWithMonthUsage[]
//   monthCount over all currencies; monthAmountMinor in opts.currency only (0 without it); both 0 without opts.month.
//   opts.groupId narrows scopeCount ("M in all" on /categories), monthCount and monthAmountMinor to the group's
//   wallets; transactionCount and recurringCount are always account-wide, like the usage checks of deleteCategory /
//   changeCategoryKind, and are what the row uses to offer plain Remove, move-and-remove and the kind change.
//   Invalid month / currency → VALIDATION (field month / currency)
```

New Server Actions for in-place editing return form state instead of redirecting:
`updateTransactionInlineAction(id, prev, formData)`, `updateTransferInlineAction(transferId, prev, formData)` (same
zod schemas and services as the edit pages; on success `{ ok: true }` + `revalidatePath("/", "layout")`), and the
Add dialog's create actions gain a `mode: "dialog"` hidden field that makes them return `{ ok: true }` instead of
redirecting. As built (step 4): the inline actions return `{ ok: true, message }` — "Saved €4.80 · Food" / "Saved
€60.00 from Cash to Bank" — which the list announces in a visually hidden status line when the row closes; errors come
back as `{ fieldErrors, message?, values }` exactly like the edit pages' actions.
`createCategoryFromEntryAction(prev, formData)` (fields `kind`, `name`) backs the entry form's "+ New category": it
returns `NewCategoryState` = `FormState & { category?: { id; name; kind } }` — `{ ok: true, message: "Added “X”.",
category }` after `revalidatePath("/", "layout")`, else the service error on `name` (or "Choose expense or income."
as the message for another kind). See "/transactions/new".

`src/lib/money.ts`: `currencyDecimals(code)`, `parseAmount(input: string, currency, opts?: { allowNegative?: boolean }): number | null`
(accepts `12`, `12.5`, `12,50`, `1 234.56`, `1,234.56`, `1.234,56`; a lone `,` is always the decimal separator; rejects
more decimals than the currency allows, negatives unless `allowNegative` (use it for a wallet's initial balance), junk,
a magnitude above `MAX_AMOUNT_MINOR` (`amountTooLargeMessage(input, currency)` gives the message for that case, null otherwise);
returns `0` for zero — callers that need > 0 must check), `formatMoney(minor, currency, opts?: { signed?: boolean })`
(en-US, narrow symbol, e.g. `-€12.50`, `+$3.00`, `¥1,500`), `minorToInputValue(minor, currency)` (e.g. `"1234.50"`).
`src/lib/currencies.ts`: `CURRENCIES: { code, name }[]` from `Intl.supportedValuesOf('currency')` with English display
names, common ones (EUR, USD, GBP, RON, CHF, JPY, CAD, AUD, SEK, NOK, DKK, PLN, HUF, CZK) pinned first;
`PINNED_CURRENCIES`, `currencyName(code)`, `isValidCurrency(code)` (uppercase 3-letter code only).
`src/lib/dates.ts`: `todayInZone(timeZone, now?)` (the user's today, see Auth → "Today"), `todayISO()`, `currentMonth()` (server local time: the fallback, scripts and tests), `isValidDate`, `isValidMonth`,
`FIRST_DATE` (`"1900-01-01"`, the first date `isValidDate` accepts), `FIRST_PERIOD_MONTH` (`"1901-01"`) /
`FIRST_PERIOD_YEAR` (`"1901"`) and `isValidPeriodMonth(value)` (`isValidMonth` from `FIRST_PERIOD_MONTH` on): **the
first month and year a period view shows.** A month view also reads the month before it (the comparison line, the
previous month's dashed line, a week of rates before it) and the /reports year view the year before, so January
1900 and the year 1900 have no period view; entries dated in 1900 are still valid and listed under "All time". Every
page that takes `?month=` (`/`, `/transactions`, `/categories`, `/wallets/<id>`, `/reports`) parses it with
`isValidPeriodMonth`: an earlier month is treated as an invalid one (the page's usual fallback), the month and period
switchers and the period `MonthGrid`s do not step before it, and `getMonthTimeline` / `getMonthInsights` /
`getMonthReport` reject an earlier month as VALIDATION. `getDailyRates`' week before `from` stops at `FIRST_DATE`.
`monthRange(month) → { from, to }` (inclusive), `shiftMonth(month, delta)`, `addDays(date, n)`, `addMonths(date, n)`
(day clamped to the target month: `"2026-01-31"` + 1 → `"2026-02-28"`), `formatDate(date)`
(`"5 Nov 2026"`), `formatMonth(month)` (`"November 2026"`).
`src/lib/calendar.ts` (no React; Monday-first): `WEEKDAY_LABELS` (`Mo`…`Su`), `WEEKDAY_NAMES`, `MONTH_LABELS`
(`Jan`…`Dec`), `monthOf(date)`, `weekdayIndex(date)` (0 = Monday), `calendarWeeks(month) → string[][]` (always 6 × 7
dates from the Monday on or before the 1st, so neighbouring months fill the gaps), `moveDate(date, key, shift) →
string | null` (day grid: arrows ±1 day / ±1 week, Home / End to Monday / Sunday, PageUp / PageDown ±1 month, with
Shift ±1 year; `null` for other keys or outside 1900–2999), `moveMonth(month, key)` (month grid, 3 columns: ±1, ±3,
Home / End to Jan / Dec, PageUp / PageDown ±1 year), `dateInMonth(date, month)`, `clampTo(value, min?, max?)`,
`dateLabel(date)` (`"Thursday 5 November 2026"`, for `aria-label`s).

## Shared UI (`src/components`)

All primitives are exported from `@/components/ui`. They take normal HTML props plus:

- `Button` `{ variant?: 'primary'|'secondary'|'ghost'|'danger'; size?: 'sm'|'md'; pending?: boolean }`;
  `LinkButton` (a `next/link` styled as a button, same `variant`/`size`); `buttonClasses(opts)`; `Spinner`.
- `SubmitButton` (client) — `Button` props + `pendingLabel?`; shows a spinner and disables itself while the parent
  form's action runs (`useFormStatus`).
- `Input`, `Textarea`, `Select` (native, children are `<option>`s) — `error?: string` sets `aria-invalid` and
  `aria-describedby="<id>-error"`.
- `Field` `{ id; label; hint?; error?; className? }` — label + control + hint + inline error (`<id>-error`); `FieldError`,
  `Label`. After a refused save every form puts the focus on its first control marked invalid: the error is read out with
  its field, and the pressed button, disabled while the action ran, has lost the focus. `useFocusInvalid(state)`
  (`src/components/ui/use-focus-invalid.ts`) gives the ref for the `<form>`: in a radio group the chosen or first radio
  gets the focus, and it is never taken out of a field of another form, nor out of any field when the refusal came with
  the page (posted before the scripts had loaded). Forms with more than one thing to focus do it themselves.
- **Answers that come late, or not at all.** A form can be gone when its answer comes: its row, menu or dialog was closed, or
  another page opened, while the save ran. The rules for every form of the signed-in app:
  - **A refusal is never dropped.** The form that is gone says it under the row it was in, else over the page
    (`useLateAnswer`, `src/components/ui/use-late-answer.ts`), after what it is about: "The wallet “Cash” was not archived.
    Wallet not found." (`refusalOf`, `src/lib/lost-answer.ts`). `sayOnPage(message)` shows it in `PageNotices`
    (`src/components/ui/page-notice.tsx`, in the `(app)` layout): a red box with a "Dismiss" ✕ above the Add button,
    on every page until it is dismissed (the same words twice are two boxes); gone with the signed-in shell.
  - **No answer is a message on the form, not the app's error page**, which would take everything typed with it
    (`withLostAnswer`, `src/lib/lost-answer.ts`). Once the scripts run, an action that throws (no connection, a proxy's error
    page, a server error) gives "No confirmation from the server: this may or may not have been saved. Check before you
    try again.", since the connection may also break after the save; passwords are not kept. The page is refreshed as
    soon as the server answers again, so that whoever checks sees what was saved (`refreshWhenAnswered` asks
    `/api/health` every 5 s for 5 minutes: without a connection a refresh ends on the browser's own error page). When the
    server does not know the action (the app was updated since the page was opened) the message asks for a reload.
    Next.js's redirects pass through (`unstable_rethrow`). The form in the page's HTML has the bare Server Action, the
    only one that can be posted without scripts.
  - **No answer moves the focus away from where the user is by then.** It is placed only while it is still in the form's
    area or on nothing in particular (`focusIsFree`, `src/components/ui/focus.ts`).
  - **A field that nobody has changed follows the stored value** when that changes under the open form (a save that was
    still on its way when the row was opened again, another tab): otherwise the next save would put the old value back.
    So do the names (`useNameField`), a category's or group's colour, the budget (amount and currency together) and
    every field of the entry form.

  `useActionDone(action, about, onDone?, initialState?)` (`src/components/ui/use-action-done.ts`) is `useActionState` with
  the first two of these rules. `about` is what the form changes and how (`["The wallet “Cash”", "archived"]`); `onDone(result, open)` runs
  once per `ok` result, from the action itself (`open` false: the form is gone). Every form of the signed-in app uses it but the
  entry form, which takes the next entry meanwhile, and the import panel; both follow the same rules in their own way.
  Plain `<form action={serverAction}>` buttons that hold no text (Pause, the delete buttons of entries) and the signed-out
  pages have the error page.
- `DatePicker` (client) `{ id; name; today: 'YYYY-MM-DD' /* the user's, from the server */; defaultValue?: 'YYYY-MM-DD' | ''; required?; error?; allowEmpty?; max?;
  align?: 'start'|'end'; placeholder? }` — used for every date field instead of `<input type="date">`. Renders a
  trigger `<button type="button" id={id} role="combobox" aria-haspopup="dialog">` styled like `Input`, showing
  `formatDate(value)` or "Pick a date", with the same `aria-invalid` / `aria-describedby="<id>-error"` convention,
  plus **`<input type="hidden" name={name} value="YYYY-MM-DD">`**: forms post exactly what a native date input
  would, so actions, zod schemas and services are unchanged. With `allowEmpty` an empty picker renders **no** hidden
  input (a GET form then leaves the parameter out of the URL) and a set one shows a "Clear date" × button.
  Uncontrolled: it reads `defaultValue` once, so a form that must reset it remounts (`key`). Added in step 6:
  `value?` + `onChange?(value)` make it controlled (the Add form's Today / Yesterday pills set the same value);
  `display?: ReactNode` replaces the trigger's text, `'aria-label'?` names the trigger when no `<label for>` does, and
  `triggerClassName?` replaces its field styling (the Add form draws it as a pill). **Without JavaScript** the trigger
  opens nothing, so until hydration (`useSyncExternalStore`) the field is a native `<input type="date" id={id}
  name={name}>` instead of the hidden input (value, `max`, `required`, `aria-invalid` / `aria-describedby` as above;
  `fieldLabel?` names it when no `<label for>` does, e.g. "Date"), and the trigger has no `id` until then: exactly one
  field posts `name` before and after hydration, and a `<label for>` names whichever control is there. The native
  input is `hidden!` and `noscript:block!`, the trigger and the clear button `noscript:hidden!` (Tailwind's
  `noscript:` = the CSS `scripting: none` media feature), so a normal load shows only the trigger and hydration moves
  nothing; a browser without that media feature keeps the old behaviour (the default date is still posted). The popover
  (`role="dialog"`, "Choose a date"): ‹ › month buttons, a "November 2026" button that switches to a `MonthGrid`
  (picking a month returns to the days; Escape there steps back instead of closing), a Monday-first 6-week grid
  (`role="grid"`, day buttons `role="gridcell"` with `aria-selected`, `aria-current="date"` for today and the full
  date as `aria-label`; neighbouring months dimmed, today ringed, the selection filled with the accent), and a footer
  with "Today" and, with `allowEmpty`, "Clear". In the month view the footer starts with a "‹ Back to days" button
  (accessible name "Back to days, <Month YYYY>", the month shown before) that returns to the day view with focus on
  the focusable day, as Escape does. Picking closes it and returns focus to the trigger. Keyboard in the
  grid: see `moveDate`; one day is in the Tab order (roving tabindex); moving past the shown month changes month.
- `MonthGrid` (client) `{ value: 'YYYY-MM' | null; thisMonth: 'YYYY-MM' /* the user's, from the server */; onSelect(month); minMonth?; maxMonth?; focusMonth?; autoFocus?; yearAction?: { label; isPressed(year); onSelect(year) } }` —
  year stepper (‹ 2026 ›) over a 3 × 4 grid of `aria-pressed` month buttons; months outside the bounds are
  disabled (`minMonth` defaults to `FIRST_PERIOD_MONTH`, the date picker's month view passes `"1900-01"`); the
  current month has a ring when not selected. Keyboard: see `moveMonth`; roving tabindex. With
  `yearAction` (only the /reports period dropdown), a full-width button for the shown year sits between the stepper
  and the months: its `label` ("Whole year", accessible name "Whole year, 2026"), `aria-pressed` from `isPressed`,
  in the Tab order; the other users pass nothing and are unchanged.
- `Popover` (client) `{ open; onClose; anchor; trigger; align?: 'start'|'end'; id?; role?: 'dialog'|'listbox'; 'aria-label'?; className? }` —
  no portal: an absolutely positioned panel under `anchor` (the trigger's `relative` wrapper). Renders nothing when
  closed; closes on Escape (unless the panel already handled it with `preventDefault`), on pointer-down outside
  `anchor` and when focus moves outside it; returns focus to `trigger` unless the user clicked or tabbed elsewhere.
  An Escape that ends an input method's composition (Japanese, Chinese, …) closes nothing: neither this, nor the
  `Dialog`, an `ExpandableRow` or "+ New category" (`isComposing(event)`, `lib/ime.ts`; there Enter is left alone too).
  It shifts itself sideways (by its position, not by a transform) to stay 8px inside the viewport, so it never causes
  horizontal scroll at 375px, and 8px inside every ancestor that clips overflow (the dialog would cut the arrow to the
  next month off its calendar). It opens **above** the anchor instead (`bottom-full mb-2`, `data-placement="above"`) when the panel does not fit
  below and there is more room above (`choosePlacement`, a pure function exported from `popover.tsx`; room is
  measured against the viewport narrowed by every ancestor that clips overflow, e.g. the dialog's scrolling body,
  with the 8px gap and 8px gutter). Above, a panel higher than that room is **cut to it and scrolls itself**
  (`max-height`, `overflow-y: auto`): nothing scrolls back beyond its top, where the calendar has its month switch.
  Below it keeps its height, since the page or the dialog can scroll on. The date picker keeps the focused day in the
  view of a cut calendar. Measured before paint on open and again on window resize, on any scroll (capture) but the
  panel's own, and when the panel's own size changes (`ResizeObserver`; the date picker's month view is shorter).
- `FormError` `{ message? }` — form-level `role="alert"` banner. `Card`, `CardHeader { title; description?; actions? }`
  (title and description `wrap-anywhere`), `CardBody`. `Badge` `{ tone?: 'neutral'|'accent'|'income'|'expense'|'transfer'|'danger' }`
  (`accent` = `bg-accent-soft text-accent-soft-foreground`, 6.0:1; the accent itself is 3.8:1 on its soft fill).
  `EmptyState` `{ title; description?; action?; icon?; headingLevel?: 2 | 3 }` — the title is an `<h2>` by default (every
  empty state today sits right under the page's `<h1>`), `headingLevel={3}` inside a section with its own `<h2>`; same
  look either way; title and description `wrap-anywhere`. `Label` is `wrap-anywhere` too (a label may quote a name:
  "Monthly budget for “…”"). `PageHeader` `{ title; description?; actions? }` (page `<h1>`; title and description `wrap-anywhere`, so a
  long unbroken wallet name cannot widen the page).
- `Amount` `{ minor; currency; kind?: TransactionKind; signed?; colorNegative?; className? }` — `tabular-nums`, coloured by kind.
- `TransactionList` (`@/components/transaction-list`) `{ items: TransactionView[]; renderActions?: (t) => ReactNode;
  showWallet?: boolean = true; emptyMessage?; className? }` — server-safe `<ul>`; also exports `transactionLabel(t)`
  ("Food", "Transfer → Savings", "Transfer ← Cash"). Wrap it in a `Card` yourself.
- The shell (`(app)/layout.tsx`) already renders the top bar, the page container (`max-w-[1240px]`, padding, room
  at the bottom for the floating Add button) and the `@modal` slot — pages just render `PageHeader` + content.
- Added by the redesign (see "UI direction" and "Screens"):
  - `Dialog` (client) `{ title; description?; onClose?; className?; children }` — the modal frame used by the
    intercepted routes; a bottom sheet below `sm`. As built: `onClose` defaults to `router.back()`, called **once**
    however often the dialog is closed (the second click of a double click, Escape while a dismissed sheet still
    slides out), or the page behind would be left as well; what is inside closes the dialog the same way with
    `useCloseDialog()` (the Add form's Cancel, and its save). `className`
    replaces the desktop width (`sm:max-w-xl` by default; the Add dialog uses `sm:max-w-2xl`); the title is an
    `<h2>` the dialog is labelled by, `description` a line under it (`aria-describedby`). Focus goes to the panel
    on open and back to the previously focused element on close; Tab / Shift+Tab cycle inside; Escape is handled on
    `window`, after document-level handlers, so an open popover inside (the date picker) closes first and the
    dialog stays; a click on the scrim while one is open does the same. The page's scroll is locked on `<html>` (with
    scrollbar-width compensation). Only the body scrolls, never the panel: the body is `relative`, or the visually hidden
    labels in it would hang from the panel and Safari's search on the page could scroll the header away for good. No
    portal (`fixed`, `z-50`). **It renders nothing once `usePathname()` differs from
    the path it opened at**: a parallel slot keeps its last content on a soft navigation to a URL it does not match, so
    a form that redirects on success, or a link inside the dialog, would otherwise leave it open over the next page.
    **Drag to close (bottom sheet, below `sm`):** the handle and the header row are one drag area (`touch-action:
    none` there only, so the body keeps scrolling and the gesture never fights it). A primary-button pointer-down
    there that is not on a button / link / field captures the pointer; the panel follows it downwards
    (`translateY`, never upwards). On release `sheetDragOutcome({ dy, height, velocity })` (exported, pure)
    decides: close when pulled more than a third of the panel's height, or on a flick faster than 0.5 px/ms that
    moved at least 24px; otherwise it springs back. Closing slides the panel out (200ms) and then calls the same
    close as ✕; with `prefers-reduced-motion: reduce` neither the slide-out nor the spring-back animates. A
    `pointercancel` springs back. From `sm` up the area does nothing.
  - `Segmented` (client) `{ name; options: { value; label }[]; value?; defaultValue?; onChange?(value);
    'aria-label'?; 'aria-labelledby'?; fullWidth?; className? }` — radio group drawn as a pill track (type
    switches, currency switch). Controlled with `value` + `onChange`, else uncontrolled with `defaultValue`;
    `fullWidth` shares the width equally between the options.
  - `PillPicker` `{ name; options: { value; label }[]; defaultValue?; error?; id?; 'aria-label'?;
    'aria-labelledby'?; required?; className? }` — radio group drawn as wrapping pills (category and wallet in the
    Add form, currency in the wallet form); a pill is at most as wide as its container and wraps a long unbroken name
    (`max-w-full wrap-anywhere`); its radius is half the one-line height (`rounded-[22px] sm:rounded-[20px]` for 44 / 40px)
    with `py-2`, so a one-line pill is the usual full pill and a wrapped one a rounded box whose lines clear its
    corners. Uncontrolled (remount with `key` to reset). A `<label for>` cannot name
    a group: label it with `aria-labelledby` pointing at a visible heading. With `id` and `error` it renders the
    error as `<id>-error` (same convention as `Field`) and sets `aria-invalid` / `aria-describedby` on the group.
    Step 6 added `onChange?(value)` (it stays uncontrolled; the Add form mirrors the wallet choice to show its
    currency) and exports `pillClasses({ selected?, error? })`, the pill look for buttons that are not radios.
  - Both are real `<input type="radio">`s (visually hidden, `sr-only`) inside `<label>`s, in a `role="radiogroup"`:
    the form posts `name=value`, arrow keys move the choice, and the focused option shows the focus ring
    (`peer-focus-visible`). `ChoiceOption` = `{ value: string; label: ReactNode }`.
  - `DayBars` `{ days: { date; value; tone? }[]; cap?; selectedDate?; hrefFor?(date) }` — the per-day bar row; with
    `hrefFor` each bar is a link.
    As built (step 3, `@/components/charts`): `{ days: { date; value; tone?: 'accent'|'income'|'muted'|'future' }[];
    max?; cap?: { date; label }; selectedDate?; hrefFor?(date); ariaLabelFor(date, value); height?; className? }`.
    Server-renderable. A CSS grid, one column per day (`repeat(N, minmax(0,1fr))`, 2px gap, 5px from `sm`); each bar
    is absolutely positioned at the bottom of its column with `height: value / max` (default `max` = the largest
    value; values above `max` are clipped to full height); a day with value 0 shows a 2px stub (`--border`, or
    `--chart-future` for tone `future`). With `selectedDate` the selected bar is accent and the others
    `--border-strong`. With `hrefFor` each column is a `next/link` (`aria-label` from `ariaLabelFor`,
    `aria-current="date"` on the selected one); without it the whole row is `aria-hidden`. `cap` adds a 24px label
    row at the top: the pill ("Rent €1,150.00", accent fill, 11px/700, `z-10` so lines drawn over the chart do not
    cover it) sits over the capped bar (aligned to its left edge in the first half of the month, its right edge in
    the second; at most 60% of the chart wide, less where the edge is nearer, then truncated), and the capped bar is drawn at full height with a square top and a 3px `--surface` gap near the
    top (a "broken axis" mark). Without `height` the row fills its parent: size it with a wrapper (the Overview
    puts it in an `absolute inset-0` div — do not pass `absolute` through `className`, `cn()` does not drop the
    row's own classes). The cap is decided by `pickScale` (`lib/chart-scale.ts`, below).
  - `ChartAxis` `{ ticks; days; className? }` — the labels under a month chart (`axisTicks`), shared by the Overview, the
    wallet page and the day strip; `aria-hidden`.
  - `RunningLine` — the SVG overlay: current, previous (dashed) or balance series scaled to the same box.
    As built (step 3): `{ series: { values; tone: 'foreground'|'muted'|'accent'; dashed? }[]; max; days; ariaLabel;
    className? }` — an `absolute inset-0` `<svg viewBox="0 0 <days*20> 200" preserveAspectRatio="none" role="img">`
    (put it in a `relative` box), `overflow-visible`, `pointer-events-none`; one `<polyline>` per series with
    `stroke="currentColor"` and a `text-*` class (`muted` = `--border-strong`, the previous-month colour), stroke 2.5
    (2 and `5 5` dashes when `dashed`), `vector-effect="non-scaling-stroke"`. Points (`linePoints(values, max, days)`):
    a start at 0 on the left edge, then day i at x = i·20 + 10 (the middle of its column), y = 200 − value/max·200;
    values past `days` are dropped.
  - `InsightCard` `{ title; value; sub?; tone?; truncateValue? }`.
    As built (step 3): `tone?: 'default'|'income'|'expense'` colours the value (`text-income` / `text-expense`);
    a `<section>` card (18px radius), title an `<h2>` 13px/600 muted, value 22px (26px from `sm`)/800 tabular, sub
    13px muted (`wrap-anywhere`). A money figure is never cut (audit LIVE2-8): the card is an `@container`, and the value's
    font size is `clamp(14px, 100cqi / var(--figure-ems), 22px | 26px)`, where `--figure-ems` is the text's width in
    ems estimated per character by `figureEms` (`src/components/ui/fit-figure.ts`, measured against Plus Jakarta Sans
    800 with a 3% margin; set inline by `figureStyle`). So an ordinary amount keeps the full size, a longer one
    ("+lei 29,463.17" in a phone's half-width card) shrinks to fit one line, and below 14px it wraps anywhere; the
    value's line box keeps the full size's height (`min-h`), so cards in a row stay level. A text value (the
    Overview's "Top category") passes `truncateValue`: full size, ellipsis, and the whole text as its `title`. The
    wallet cards on /wallets size their balance the same way (16px to 28px).
  - `ExpandableRow` (client) — a row button + an in-place panel with one-open-at-a-time behaviour per list.
    As built (step 4, `components/ui/expandable-row.tsx`): `ExpandableList { children; defaultOpenId? }` holds the
    open row id (one open row across everything inside it, e.g. every day group of a page) and renders a visually
    hidden `role="status"` line; it renders no element of its own. `ExpandableRow { id; summary; panel; panelLabel;
    className?; buttonClassName?; after? }` is an `<li>` (`bg-surface-open` while open) holding a full-width
    `<button type="button" aria-expanded aria-controls>` with `summary` inside (phrasing content only), then `after`
    (outside the button), then — only while open — `<div role="region" aria-label={panelLabel}>` with `panel`, so a
    closed row costs nothing. Escape closes the open row and focuses its button when the event's target is inside
    the row and nothing handled it first (listened on `window`, like `Dialog`, so an open date picker inside closes
    first). `useExpandableRow()` (inside a panel) gives `close({ restoreFocus? })` (Cancel; the focus goes back to the
    row's button by default, only from the row itself or from nowhere; returns whether it was free to be placed),
    `saved(message?, editorOpen = true)` (announce + close; the row **stays open** when its forms hold something else than
    when the save was sent, since closing would drop what was typed meanwhile, and with `editorOpen` false, when the editor
    that was saved has been closed since: the row that is open now is another one, or was opened again) and
    `refused(message)` (the save of an editor that has been closed since was refused: a `FormError` under the row's button
    until the row is opened or closed or something is saved in it; over the page when the row is gone too).
    `useSayRefused()` gives a form `refused` in a row and `sayOnPage` elsewhere. The status line is emptied before each
    message, so that the same words twice are read out twice.
    `toggleOpen(current, id)` is the pure click rule.
  - `CurrencySwitch` `{ currencies; value; hrefFor(code) }`.
    As built (step 3): a `<nav aria-label="Currency">` (overridable with `aria-label`) holding a `Segmented`-styled
    track of `next/link`s (`scroll={false}`, `title` = the currency name, `aria-current="true"` on `value`); a `value`
    missing from `currencies` is added (codes sorted) so the selection always shows. The track scrolls sideways
    inside itself instead of widening the page. Server-renderable.
  - `MonthSwitcher` (client, `components/dashboard/month-switcher.tsx`) gained `extraParams?: Record<string,string>`
    in step 3: kept on every link it builds (`{ currency: "RON" }` → `/?month=2026-10&currency=RON`, the current
    month → `/?currency=RON`).
  - Chart and Overview helpers (pure, step 3): `lib/chart-scale.ts` — `median`, `pickScale(days) → { max;
    cappedDate? }` (cap the largest day when it is more than `CAP_FACTOR` = 3 × the median of the non-zero days
    **and** more than `CAP_HEADROOM` = 1.2 × the next largest day; then `max` = that next day × 1.2; otherwise `max`
    = the largest day; earliest on a tie), `cumulative(values)`, `axisTicks(monthShort, length, today | null)`.
    `lib/overview.ts` — `resolveOverviewCurrency(requested, heldCurrencies, pickDefault)`, `overviewHref(month,
    currency, maxMonth, basePath = "/")` (step 7 added `basePath` for `/categories`), `paceSummary(…)`, `toneOf(minor)`, `shortDateLabel(date, today)`, `monthName`,
    `monthShortName`, `monthLength`.
  - Added in step 5 (wallets): `DayBar` gains `base?: { value; tone }`, a lower segment of a stacked bar drawn
    from the bottom in its own tone (`value` stays the bar's total; dropped while a day is selected).
    `RunningLine` gains `min?` (the value at the bottom of the box, default 0) and a series' `start?` (the value on
    the left edge, default 0); `linePoints(values, max, days, min = 0, start = 0)` clamps values to the box. The
    Overview's calls are unchanged. `BigAmount` (`components/ui/big-amount.tsx`, from `entry-form.tsx`) `{ id; name;
    label; currency; currencyText; defaultValue?; error?; hint?; autoFocus?; compact?; required? = true;
    signToggle? = false }` and
    `amountPlaceholder(currency)` ("0.00" / "0"; safe for a half-typed code). `Popover` accepts `role="menu"`.
    `ActionButton` (`components/wallets/action-button.tsx`) gains `size`, `buttonClassName`, `role="menuitem"` and
    `onDone(result)` (called once with each `ok` result, through `useActionDone` in `components/ui/use-action-done.ts`:
    from the action itself, not from an effect on its state, because the refreshed page arrives with the result and a
    form that is gone from it never runs the effect). `DayList` gains `aside?(date)` (replaces the day's net on the
    right of the header) and `showWallet?` (default true); `totals` is optional. `lib/day-labels.ts` adds
    `balanceAfterLabel(closingMinor, currency)`. `lib/wallet-chart.ts` (pure): `balanceRange`, `isFlat`,
    `sparklinePoints`, `walletBars`, `changeLabel`, `entryCountLabel` (see the wallet screens).
  - `AccountMenu` (client, `components/shell/account-menu.tsx`) `{ displayName; username; email }` — the
    initials button (`initials(displayName)` from `lib/user-id.ts`: first letters of the first and last word, or
    the first two letters of a single word; `.`, `_`, `-` also split words) and a `Popover` with the Auth section's
    lines, an Account settings link (`next/link` to `/account`, ghost button with `UserIcon`; closes the popover
    when clicked) and Sign out.
  - `AddButton` (`components/shell/add-button.tsx`) `{ href? = "/transactions/new"; shellDefault? }` — the
    floating Add button. The layout renders `<AddButton shellDefault />`; a page that wants another target renders
    `<AddButton href="/transactions/new?wallet=<id>" />` anywhere in its markup and the shell's one hides itself
    (`body:has([data-add-button="page"]) [data-add-button="default"] { display: none }` in `globals.css`; no JS).
    `NewEntryShortcut` (client, renders nothing) pushes the `href` of whichever Add button is shown when
    `isNewEntryShortcut(event)` (`lib/shortcuts.ts`) is true: key `n`/`N`, no Ctrl/Alt/Meta, not auto-repeat or IME
    composition, not already handled, target not an input, textarea, select or contenteditable and not inside an
    open `aria-modal` dialog — and no modal dialog is open at all. While a row is open for in-place editing
    (`[data-expandable-open]`) and on the full Add page (`[data-add-page]`, where it would open an empty form over the
    one being filled in) CSS hides the button and N does nothing.
  - Main menu (`components/shell/nav.tsx`): `NAV_ITEMS` is the single list of destinations; `MainMenu` marks the
    entry for the page in the layout's `children` slot (`useSelectedLayoutSegment()`), not the URL, so while a
    dialog route is intercepted the page behind stays highlighted.

Theme tokens (`src/app/globals.css`, light + dark via `prefers-color-scheme`) — use these utilities, not raw palette
colours: `bg-background`, `bg-surface`, `bg-surface-muted`, `bg-surface-raised`, `bg-surface-open`, `bg-field`,
`border-border`, `border-border-strong`, `text-foreground`, `text-muted-foreground`,
`bg-accent`/`bg-accent-soft`/`text-accent-soft-foreground`/`text-accent-foreground`/`hover:bg-accent-hover`,
`text-accent-hover` (link text: the accent itself is 4.19:1 on Sand, too low for small text; `text-accent` only inside
a popover on `--surface`, 4.68:1),
`text-income`/`bg-income-soft`, `text-expense`/`bg-expense-soft`/`bg-expense-dot`, `text-transfer`/`bg-transfer-soft`,
`text-danger`/`bg-danger`/`bg-danger-soft`, `bg-chart-future`, `bg-chart-ramp-1`…`5`, `bg-scrim`, `outline-ring`. The
values (Sand light, Graphite dark) are in "UI direction".

## Screens

The look, tokens and shared patterns are in "UI direction" below; the reference mock-ups are the Design canvas
listed there. Every amount is shown in its own currency; nothing is converted (the exception is the
"All in <currency>" view of the Overview, the /transactions day strip, /categories and /reports, below). Where a screen shows one currency
at a time it has a currency switch (`?currency=XXX`, see `pickDefaultCurrency`).

- **/login, /register** — a centred card on the page background (brand mark + "Expenses" above it; a faint
  decorative row of bars along the bottom of the page, `aria-hidden`), inline field errors, link between the two.
  Login: "User ID or email" + password. Register: user ID and password (required), then email, first name and
  surname in a section headed "Optional: email and name" (a `<details>` that starts open), with a hint under the
  user ID stating the allowed characters. As built before the redesign and still required: values are echoed back
  after an error (never the password); `autocomplete` is `username` / `current-password` on login and `username` /
  `new-password` / `email` / `given-name` / `family-name` on register; the user ID and identifier inputs turn off
  autocapitalise / autocorrect / spellcheck.
- **App shell** (`(app)/layout.tsx`) — **no sidebar and no bottom tab bar.** A top bar on every signed-in page:
  brand mark + "Expenses" (links to `/`), then the main menu **Overview · Transactions · Wallets · Categories ·
  Reports · Import & export** (`aria-current="page"` on the active one, shown as a filled pill), then the account button
  (initials from `user.displayName` in a circle) opening a popover with the display name, the user-ID / email line
  (see Auth) and Sign out. **Group switcher** (only with two or more wallet groups): a select left of the account
  button, see "Wallet groups". On narrow screens the bar is two rows: brand + account button, then the menu as a
  horizontally scrolling row of pills (no wrapping, no hidden "more" menu). Page content sits in a centred
  container (`max-w-[1240px]`, 32px side padding on desktop, 12–16px on phones).
  **Add button:** a floating pill "+ Add" fixed at the bottom-right of every signed-in page (on phones a 60px round
  button), linking to `/transactions/new` (which opens as a dialog, below). Pressing **N** anywhere outside a text
  field does the same. Pages that preselect a wallet (wallet detail) point it at `?wallet=<id>`. The full
  `/transactions/new` page is the form already: no button there, and N does nothing.
- **Dialogs** — `/transactions/new` opens as a modal dialog over the page it was opened from (Next.js parallel
  route `@modal` + an intercepting route in `(app)`; read
  `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/intercepting-routes.md` and
  `parallel-routes.md` first). Visiting that URL directly (reload, new tab, no JS) renders the same form
  as a normal page. `/wallets/new` and `/wallets/[id]/edit` were dialogs too until 2026-12-09 and are plain pages
  now (below). The dialog: `role="dialog"`, `aria-modal`, labelled by its heading, focus moved into it and
  trapped, Escape and the ✕ close it (`router.back()`), the page behind is dimmed (`--scrim`). On phones it is a
  bottom sheet (rounded top, drag handle, full width). After a successful save the dialog closes and the page
  behind refreshes (`router.refresh()`); nothing redirects inside the dialog. A link in it that leads to another page
  ("Manage categories", "Create a wallet") takes the dialog's place in the history (`replace`), so Back leads to the
  page behind it: Next.js would show a dialog that Back brings back, but without the page it was opened over, and the
  first refresh after a save or "+ New category" in it ends on the full `/transactions/new` page, empty.
  - As built (step 1; the wallet routes taken out 2026-12-09): `src/app/(app)/@modal/` has `default.tsx` (null),
    the intercepted `(.)transactions/new`, and **a `page.tsx` returning null at every other `(app)` route**
    (`page.tsx` for `/`, `transactions/`, `transactions/[id]/edit/`, `transactions/transfers/[id]/edit/`,
    `wallets/`, `wallets/new/`, `wallets/[id]/`, `wallets/[id]/edit/`, `categories/`, `reports/`, `data/`, `account/`, `rates/`). Without them a soft navigation out of a dialog leaves
    the slot on the dialog's segment, and in `next dev` opening the same dialog again was then ignored. The docs'
    catch-all `@modal/[...catchAll]` is not usable: Next 16's strict route matching then rejects the `(auth)`
    pages. A new `(app)` page needs its null page here; `tests/shell.test.tsx` fails until it has one. The full page and its intercepted copy render one shared body from
    the page's folder, `NewEntry` (`transactions/new/new-entry.tsx`), so the form is not forked. The dialog
    calls `requireUser()` itself. Since step 6 the dialog closes itself after a save
    (`router.back()`, then `router.refresh()`) and its Cancel closes it like the ✕; see /transactions/new. The Add
    dialog ignores `?returnTo=`.
  - **Only a route that can never sit behind the Add dialog may be intercepted** (so: only `/transactions/new`,
    where N does nothing; `tests/audit/LIVE2-dialog-routes.test.ts`). Next.js intercepts a route for any request
    carrying `Next-URL`, and a refresh behind the open Add dialog ("+ New category", a save) refetches the page
    behind with `Next-URL` set to that page's own path. While `/wallets/new` and `/wallets/<id>/edit` were
    intercepted, one of them loaded directly (a reload, a new tab) came back from that refresh as its own dialog,
    and the Add dialog turned into the full `/transactions/new`, losing what was typed in both forms (LIVE2-1).
    It cannot be worked around in `src/proxy.ts`: the proxy cannot tell that refresh from a prefetch (Next.js
    removes the prefetch header before the proxy runs), and dropping `Next-URL` from either makes Next.js redirect
    to a new `_rsc` value, which the client retries without end.
- **App shell, as built (step 1):** the top bar is a full-width `bg-surface` strip with a bottom border (not
  sticky); inside, the same `max-w-[1240px]` container as the page (16px side padding on phones, 24px from `sm`,
  32px from `lg`). From `sm` up it is one row — brand, menu (takes the remaining width and scrolls sideways if it
  must), account button; between `sm` and `md` the "Expenses" word is visually hidden to make room. Below `sm`:
  brand + account, then the menu row. On load the menu scrolls itself (not the page) so the active pill is visible.
  The page container has `pb-32` so the last content clears the Add button. The Add button is 60px round below
  `sm` (`aria-label="Add transaction"`, the visible word "Add" from `sm` up), fixed 16px from the right and bottom
  (respecting the safe-area inset), 32px from `sm`.
- **Primitives restyled with the tokens (step 1):** `Card` radius 20px, no shadow; `Button` fully rounded,
  semibold, `md` 44px tall, `sm` 36px, secondary = transparent with a `--border` outline; `Input` / `Select` /
  `DatePicker` trigger 44px, radius 12px, `--field` background, `--border` border; `PageHeader` title 28px/800.
  Body text is 14px (`text-sm` on `<body>`). `--danger-hover` (only the solid danger button's hover) is kept
  outside the token table: `#9A3A22` / `#FFB8A3`.
- **/** Overview — empty state as before (create your first wallet / all wallets archived). With a wallet group
  selected (see "Wallet groups") everything below covers only that group's wallets and the group's name is appended
  to the heading ("November 2026 · EUR · Business"). Otherwise, top to bottom:
  1. **Month chart card** — heading "November 2026 · EUR" with the month switcher (existing `MonthSwitcher`, the
     month in `?month=`) and the currency switch; the big number is the month's expenses in that currency
     ("€1,401.39 spent so far" for the current month, "spent" for a past one; `headlineAmountClass`: a figure longer
     than 16 characters is 26px below `sm`, and any may wrap, never truncated). The chart: one bar per calendar day
     (that day's expenses, accent colour; days after today in `--chart-future`), a solid line for the running total
     of expenses through the month, and a dashed line for the previous month's running total. One very large day
     (more than ~3× the median of the month's non-zero days) is capped at the top of the chart and labelled
     ("Rent €1,150" — its largest entry's note or category). Legend: Each day · Running total · <previous month>.
     The chart is `role="img"` with an `aria-label` summary; a visually hidden table lists the days.
  2. **Four insight cards** for the same month and currency: **Net this month** (income − expenses, signed,
     coloured), **Top category** (name, share and amount), **Pace vs <previous month>** (expenses through day N
     this month minus through day N last month, "less/more spent than by 8 Oct"), **No-spend days** ("1 of 8",
     plus the previous month's figure).
  3. **Budgets** (only when the account has a budget; `BudgetsCard`, see "Budgets → Screens").
  4. **Wallets** (active; name, this month's change, balance) and **Latest** (5 most recent entries, all wallets,
     with a link to Transactions), side by side from `lg` up.
  - **Converted view** (`src/lib/fx.ts`, `src/server/exchange-rates.ts`). `?view=` applies to the whole page:
    - `all` (default, left out of the URL): every wallet counts, converted into the selected currency.
      - **Month chart card, big number and the four insight cards**: `getMonthTimeline` / `getMonthInsights` with
        `convert: { rates }` — expenses and income of every wallet (archived included, as before), summed per
        date, kind and currency, each sum converted at **that date's** rate (`tableOn`: the latest business day on
        or before it, so a Saturday uses Friday's), then added. The largest day's label and the top category
        compare converted amounts. A line under the heading: "All wallets, converted at each day's rate · European
        Central Bank, via Frankfurter".
      - **Wallets card**: starts with "Total in <currency>": every active wallet, converted at the **latest** rate (a past month: the rate of its last day, see below)
        (`convertedTotal`: each wallet converted once, rounded half away from zero to the target's decimals, then
        added), shown with "≈"; a wallet in another currency shows "≈ <converted balance>" under its own balance.
        Under the total: "Rates of 6 Nov 2026 · European Central Bank, via Frankfurter".
    - `only`: the page as before the converted view — the month figures for the selected currency only, and the
      Wallets card limited to the wallets in that currency with their plain sum.
    The switch ("All in EUR · EUR only", links, `ConvertSwitch` = `WalletsViewSwitch` labelled "Currencies counted"
    plus a "Rates" link to `/rates?returnTo=<this page>`) sits next to the currency switch and is shown when the
    user holds a wallet (archived included) in another currency; otherwise the view is `all` and nothing is
    converted. The month switcher and the currency switch keep `view=only`. A currency with no rate (not quoted by
    the provider and no own rate, rates switched off, or the provider unreachable with nothing stored) is left out,
    with a note naming it (`walletsTotalNotes` / `monthConversionNotes`; `missingCurrencies` from the month
    services) and an "Enter a rate for KWD" link to `/rates?currency=KWD` (`ConversionNotes`, `ratesNeeded`: the target
    currency itself when it is the one without a rate).
    - **Left out only on some days** (`rateGap`): a currency that converts on some of the days lacks only its entries on
      the others, and the note says which: "No exchange rate for KWD before 24 Dec 2026. Not included: KWD entries
      before that day." (an own rate that starts inside the month), "… for BGN from 2 Jan 2026 on. …" (the provider
      stopped quoting it) or "… from 2 Jan 2026 to 30 Jun 2026. …" (then an own rate). It names the one of the two
      without a rate then, the target or the one left out, never EUR. Days before the first stored one in an outage read
      "Exchange rates before 26 Oct 2026 are not available now. Not included: USD entries before that day.", without
      the link to enter a rate. The same note appears when only the period compared with (the
      previous month, or year on /reports) left something out; the /transactions strip compares nothing, so
      `getMonthTimeline` names only what the shown month left out.
    - **Wallets card for a past month**: the balances at the end of that month's last day (`getDashboard` with
      `balanceOn` = that day;
      "Balances at the end of 31 Oct 2026" under the heading) converted at that day's rates (`tableFor(conv,
      lastDay)`, the latest business day on or before it). The current month keeps today's balances (`balanceOn` =
      today: future-dated entries left out, the same number as /wallets and the wallet page; no "projected" hint
      here) and today's (latest) rates. The month change column is the month's in − out either way.
    - **Notes**: "Rates of 6 Nov 2026 · <source>"; during an outage "Exchange rates could not be updated: rates
      from 6 Nov 2026 · <source>" (and for the month figures "…: rates from 6 Nov 2026 stand in for later days."), only
      when a weekday of the shown period, also one in the middle of a year, is without rates because of the outage
      (`standInDate`), not when the days that failed are another period's;
      "KWD: your own rate." when a wallet was converted with the user's own rate; with no provider table at all but
      own rates, the month line reads "All wallets, converted at your own rates".
    - The same view and controls are on the **/transactions day strip** and **/categories** (below).

### Exchange rates (`src/server/exchange-rates.ts`, `src/server/manual-rates.ts`, `src/lib/fx.ts`)

- **Provider**: Frankfurter (`https://api.frankfurter.dev/v1/<from>..<to>?base=EUR`), ECB reference rates, no API
  key, cross rates through EUR. A converted view asks `getDailyRates(from, to)` for the days from a week before
  `from` to `min(to, today)`, where today is the **UTC** date (Frankfurter answers a range that starts later with 404,
  which would read as an outage); for a range that starts after today, the week before today. The ranges: the Overview
  and the strip, the previous and the shown month; /categories, the shown month; /reports, the previous and the shown
  year, or the previous and the shown month, one range. Requests are made only when something needs converting; 4 s
  timeout; never throws.
- **Stored in the database, shared by every user and process**: each published day's rates in `exchange_rates`,
  each calendar day asked about in `exchange_rate_days`. The database is looked up first and only the days it has
  no current answer for are fetched (one request for the span from the first to the last such day). A day's answer
  is final once it was fetched after that day ended (UTC); a day fetched on or before itself (today) is fetched
  again after 6 h, and so is a day whose answer is dated more than 5 minutes after now (stored while the server's clock
  ran ahead). A response with no days is accepted for a weekend-only range, else it is a failure. Days before
  the provider's first day (`PROVIDER_FIRST_DATE`, 1999-01-04, the start of the ECB series; Frankfurter answers 404
  for a range entirely before it) are never asked for: the fetch range is clamped to start there, a range entirely
  before it fetches nothing and is no failure and leaves nothing `unanswered` (those days simply have no provider rate).
- **Outage**: the request fails → the most recent stored day on or before each date is used (the stored days of
  the range plus the latest stored day before it), the result lists the weekdays it lacks (`unanswered`), the notes say "rates
  from <date>", and the next try waits 10 min (in memory, per process). A date before every stored day then has no
  rate (`tableOn` returns null for it): its currencies are left out and named, as with no rates at all. With complete
  rates a date before the first day uses the first day (only before the provider's first published day, since the
  range starts a week before `from`). Nothing stored and the provider down →
  null (the currencies are left out with "Exchange rates are not available now").
- **Rates are exact decimals**: `numeric` columns, read back as strings; a provider rate is stored as JavaScript's
  shortest round-trip decimal of the JSON number (what the provider wrote), a manual one as typed (normalised by
  `parseRateInput`). They become a JS number only for the conversion maths, whose result is rounded to the
  target's minor units.
- **The user's own rates** (`manual_exchange_rates`): "1 KWD = 3.25 EUR from 1 Nov 2026". `tableFor(conv, date)`
  starts from the provider's table for the date (`tableOn`) and adds, for each currency the provider has **no**
  rate for that day, the latest own rate with `effectiveDate` ≤ date (none before the first one). A manual rate is
  never used where the provider has one. Its base must have a rate itself that day: EUR, a provider currency, or
  another manual currency (resolved in passes). Without any provider table (switched off, or nothing stored) the
  table's base is EUR and holds only the own rates that resolve against EUR. Own rates apply also with
  `EXCHANGE_RATES=false`.
- `EXCHANGE_RATES=false` turns the provider off (no request; stored provider rates are not used either).

- **/rates** — "Exchange rates": not in the main menu; linked from `ConvertSwitch` ("Rates") and from a conversion
  note's "Enter a rate for …" (`?returnTo=` through `safeReturnTo`; a "← Back" link then). A status line (provider
  switched off / "The provider (…) quotes N currencies; its latest rates are of <date>" / not loaded yet). One card
  per currency from `currenciesNeedingRates(held, quoted, withManual)`: the currencies the user holds (archived
  wallets included) that the provider's latest stored day does not quote, plus any with own rates, plus the held ones
  named in `?currency=KWD,ISK` (the link of a conversion note: the provider may quote them now but not in the month the
  note is about), never EUR (with nothing quoted — off or never loaded — every held currency but EUR). Each card: "KWD · Kuwaiti Dinar", the
  existing rates ("From 1 Nov 2026: 1 KWD = 3.25 EUR", each with Remove), and the form "1 KWD = [rate] [currency ▾]
  From [date]" + "Save rate" (`RateForm`: fields `currency` (hidden), `rate`, `base` (EUR, then the other held
  currencies), `effectiveDate` (today by default); keyed on the action result). A currency the provider now quotes
  says a rate of the user's own is only used on days the provider has none. No currency needing a rate → "The provider
  quotes every currency you hold". Actions `setManualRateAction` / `deleteManualRateAction` (`requireUser`, zod
  shape, service, `serviceErrorState`, `revalidatePath("/", "layout")`; success messages "Saved: from 1 Nov 2026,
  1 KWD = 3.25 EUR." / "Removed: from 1 Nov 2026, 1 KWD = 3.25 EUR.", the later one in the card's status line; the
  second names the rate because a live region says nothing when its text stays the same). `@modal/rates/page.tsx` returns null.
  Manual rates travel in the JSON backup (`manualRates`, imported additively; see "Import / export"), not in the CSV.
  - As built (step 3; `page.tsx`, `components/dashboard/month-chart.tsx`, `overview-lists.tsx`):
    - **Currency**: `?currency=` is used when it is a valid code (`isValidCurrency`, uppercase only) of a wallet the
      user holds, archived included; anything else falls back to `pickDefaultCurrency(userId, month)`
      (`resolveOverviewCurrency`). The month switcher keeps `currency` in its links **only when it came from the
      URL**; a defaulted currency is re-picked for each month. The currency switch's links keep the month
      (`overviewHref`). The switch lists `listUserCurrencies` (plus the current value, see `CurrencySwitch`) and is
      left out when that is a single currency equal to the current one. No wallets at all (or none active and so
      no default) → the empty state with "Welcome, <displayName>" as before.
    - The `<h1>` is the small "November 2026 · EUR" line over the big number (34px, 42px from `sm`); there is no
      "Dashboard" title or "Hello" line. The month switcher and currency switch sit at the top right (wrapping under
      the number on phones), then the legend, then the chart box (160px, 240px from `sm`), then the axis labels.
    - **Chart scales**: the bars and the lines share the box but not the scale (the legend's `title` says so).
      Bars: `pickScale` over the whole month's daily expenses, then divided by 0.6 so the tallest ordinary bar
      reaches 60% of the bar area and the lines above stay readable; a capped day reaches the top under its label
      (`largestDay.label` + amount, or the amount alone when there is no label). Bars after day N use tone
      `future` (a future-dated entry shows as a `--chart-future` bar). Lines: max = the larger of the two plotted
      running totals' last values; this month's line stops at day N; the previous month's line is cut to this
      month's length (31 October is not drawn on a November chart).
    - **Axis**: "1 Nov", 15, 22, the last day, and "<N> · today" for the current month; a fixed label closer than 5
      days to today's is dropped (7 for "1 Nov", and for all of them in the last three days of the month, when today's
      label is moved in from the edge), so that no two touch on a phone 320px wide (if that is "1 Nov", today's label
      becomes "2 Nov · today"). Labels sit under their day's column but never leave the
      chart; the first and last are aligned to the edges.
    - **Text alternative**: the line SVG is the `role="img"` with the summary ("Spending in EUR, November 2026:
      €1,401.39 by 8 Nov, against €1,434.05 by 8 Oct. Largest day: 2 Nov, €1,150.00 (Rent). Bars show each day; the
      lines show running totals on their own scale."); the bars are `aria-hidden`; a `sr-only` table (Day / Spent /
      Income) lists days 1..N plus any later day with entries.
    - **Cards**: "Net this month" ("Net in October" for a past month), value signed, `toneOf`; "Top category" or
      "—" with "No spending this month"; "Pace vs <previous month>": value = this month − previous through day N,
      signed ("-€32.66" = less spent), income tone when less, expense tone when more, "the same as by 8 Oct" when
      equal; for a past month the sub is "less/more spent over the whole month" when day N covers the whole
      previous month, else "…than by 30 Oct" (a 30-day month against a 31-day one); "No-spend days" "1 of 8" /
      "October had 8 of 31". Two columns on phones, four from `lg`.
    - **Wallets**: `getDashboard().wallets` (active, every currency), change = `getWalletMonth(…).inMinor −
      outMinor` for the shown month ("no change" when 0; `text-income` / `text-expense`), balance = today's balance
      (`text-expense` when negative), a "Manage" link to `/wallets`; rows link to `/wallets/<id>` (`?month=` added
      for a past month). **Latest**: `getDashboard().recent.slice(0, 5)`; a row is the dot (`bg-expense-dot` /
      `bg-income` / `bg-transfer`), `transactionLabel`, "Today / Yesterday / 6 Nov · note · wallet", and the signed
      amount (income `text-income`, expense `text-foreground`, transfers `text-transfer`; a cross-currency transfer
      shows only its own leg).
- **/transactions** — (with a wallet group selected the list, totals, strip, currency picker and wallet options are
  narrowed to it and "Export CSV" carries `group=<id>`; an explicit `wallet` filter wins: the page looks it up among
  all the user's wallets, archived included (`resolveWalletFilter`), so the strip, its switches and the Wallet chip
  follow it, and the chip's options add it after the group's wallets) filter chips at the top (month, wallet, type, categories, tags, amount; each opens a popover; a search field
  for the note, category and tag names), then the **day strip**, then the list. A "Select" button switches the list into
  **selection mode** for bulk edits (below); an open row's footer has **Duplicate**. **The default view is the current month**
  (`?month=YYYY-MM`, with "All time" in the month chip; explicit `from`/`to` still work and override `month`).
  - **Day strip** (only when one month is shown): a bar per day of that month for expenses in one currency — the
    filtered wallet's currency, else the currency switch's value. Clicking a bar narrows the list to that day
    (`from=to=<date>`); the selected day's bar is in the accent colour. `role="group"` of buttons with labels like
    "3 November: €64.20 spent".
  - **List**: entries grouped by day, newest first. Each day has a header ("Today · Sunday 8", "Tuesday 3") and
    the day's net per currency on the right (over all matches of the filters, not only the page; each signed amount
    is a `whitespace-nowrap` unit, the line wraps only between them). Rows: a dot
    coloured by kind, category (or "Transfer → Savings"), note · wallet, signed amount (income in `--income`,
    expenses in the text colour, transfers muted; a cross-currency transfer also shows the other leg's amount). An
    entry made by a repeating rule has a small loop marker after its category (see "Recurring entries"); the page
    header has a "Repeating" button to `/recurring`.
  - **In-place editing**: a row is a button (`aria-expanded`); activating it opens an edit form under the row
    (amount, category, wallet, date, note; for a transfer: from, to, sent, received when the currencies differ,
    date, note) with Delete (confirms), Cancel and Save. One row open at a time; Escape or Cancel closes it and
    returns focus to the row. Save stays on the page (the action returns form state; `revalidatePath`), errors
    show inline in the open form. The edit pages (`/transactions/<id>/edit`, `/transactions/transfers/<id>/edit`)
    remain for direct links and no-JS use.
  - Pagination and "Export CSV" (current filters) stay; the export link moves into the chip row.
  - As built (step 4; `page.tsx`, `components/transactions/{list-params,filter-chips,day-strip,day-list,inline-edit}`,
    `lib/day-labels.ts`):
    - **URL state** (`list-params.ts`): `month` (`YYYY-MM` or `all`; absent = the current month), `wallet`, `kind`,
      `category` and `tag` (each one id or several, comma-separated: `?category=1,2,3`; `ListParams.categories` /
      `tags`, ascending, deduped, at most 100; a repeated key — `?category=1&category=2`, what the no-JS multiple select
      sends — is read too and redirected to the comma form, `hasRepeatedParams`), `min` / `max` (the amount range in major
      units, kept as typed even when invalid so the page can say so: `amountRangeErrors`; `listFilters` passes only the
      valid bounds), `from`, `to`, `q`, `page`, `currency` (a valid uppercase code; only picks the strip's currency,
      not a filter) and `select` (`1` = selection mode, `page` = selection mode with every shown row ticked; not a filter;
      kept by `listHref`, dropped by `exportCsvHref`). `listHref` writes commas unencoded; `toggleIdHref(params,
      'categories' | 'tags', id)` adds or removes one id (page 1). Other invalid values are dropped, including an id a
      Postgres integer cannot hold (above 2147483647; every URL and form id goes through `parseIdText` in
      `src/lib/ids.ts`). `resolveView(params, thisMonth)` → `{ type: 'month', month }`,
      `{ type: 'all' }` or `{ type: 'range', from?, to? }` (any `from`/`to` wins over `month`); `listFilters` turns
      that into `TransactionFilters`. `hasFilters` counts a month only when it differs from the current one
      (`?month=<current>` is not a filter) and ignores `currency` and `page`. `monthHref` / `dayHref` keep the other
      filters and the currency and leave the current month out of the URL; `exportCsvHref` drops page and currency.
    - **Header**: "Transactions" and "N entries this month" / "N entries in October 2026" / "N entries" (all time) /
      "N match your filters" (any wallet, type, category, tag, amount, search or date range). No Add button (the floating
      one). Header actions: "Select" (secondary; `listHref(params, { select: 'on' })`, shown when the list has entries) —
      "Done selecting" (primary) in selection mode — then "Repeating".
    - **Chip row** (`FilterChips`, client): Month · Wallet · Type · Category · Tag · Amount pills (`pillClasses`; the selected
      style when set — the month chip only away from the current month), each opening a `Popover` (Tag only when the
      user has a tag or one is selected; ids that are no wallet / tag / category of theirs read "Unknown wallet" /
      "Unknown tag" / "Unknown category" and match nothing). The row shows and builds on the list last asked for, which
      is ahead of the list on screen while the answer is on its way (`useOptimistic`), so quick picks add up on a slow
      connection. **Category and Tag are multi-select**: the listbox has `aria-multiselectable="true"`, an option
      toggles its id in the URL (`toggleIdHref`) and the panel stays open (the option keeps a stable key, so focus stays
      on it across the navigation); "All categories" / "All tags" clears and closes; categories with a colour show its dot.
      The chip reads the one name, "Food +2" for several. **Amount** (`aria-haspopup="dialog"`, panel "Choose an amount
      range"): "At least" / "At most" text inputs (`inputMode="decimal"`, 44px), a hint "Each entry is compared in its
      own currency. Both bounds are included.", Apply (pushes `listHref` with `min` / `max`) and "Any amount" when set;
      the chip reads "10 – 50", "≥ 10" or "≤ 50". An invalid bound is left out of the list and named in a
      `role="alert"` line under the row ("Amount filter not applied: The minimum cannot be negative."); the panel shows
      it on its field (`aria-invalid`). Wallet,
      Type, Category and Tag: `aria-haspopup="listbox"`, a `role="listbox"` panel of `next/link` options (`role="option"`,
      `aria-selected`, a ✓ on the chosen one; Category grouped Expense / Income in `role="group"`s; archived wallets,
      those of an archived group included, marked); opening focuses the selected option, Up / Down / Home / End move,
      Enter follows the link, Tab leaves.
      A set chip shows the value ("Cash") with "Wallet:" visually hidden. **Month**: `aria-haspopup="dialog"` — a
      `MonthGrid` (its own ‹ year › stepper; picking pushes the URL) over a row of links "‹ Oct", "All time", "Dec ›".
      Its label is `viewLabel`: "November 2026", "All time", "5 Nov – 12 Nov", "3 Nov", "From 5 Nov", "Until 12 Nov"
      (the year is added outside the current year). "Clear" (a text link to `/transactions`) when `hasFilters`. The
      search (label "Search notes, categories and tags", placeholder "Search notes, tags…") is a GET
      `<form role="search" action="/transactions">` with hidden inputs for the other params, `select` included (no-JS)
      and `onSubmit` pushing a clean URL (an empty search drops `q`); the box keeps the focus and what is typed on (a
      letter typed outside a field may be a page shortcut), except on a touch screen, where it gives the focus up and
      the keyboard closes; Clear, Back and links rewrite it; then the Export CSV pill (hidden when the list
      is empty). At 375px the chips wrap and the search + export share a full-width line.
      **Clean URLs**: a request with any empty (or blank) query value (`?q=`, `?wallet=` from a no-JS form) is
      redirected to `listHref(parseListParams(query))` (`hasEmptyParams`), with the bulk result (`done`) unless that is the
      blank one.
      **Without JavaScript** (`NoScriptFilters`, server, rendered by the page inside `<noscript>`): a GET
      `<form action="/transactions" aria-label="Filters">` of native selects — Month (next month, the current month
      as the empty default, the 24 before it, the month in view if older, "All time"), Wallet ("All wallets", archived
      marked, an unknown id as "Unknown wallet"), Type, "Categories (none = all)" (a `<select multiple>` with `<optgroup>` Expense / Income), "Tags (none =
      all)" (`<select multiple>`, unknown ids as "Unknown tag"; under the chip's rule), "At least" / "At most" (text
      inputs, `#no-script-min` is the Amount chip's fallback link target, errors under them) — with hidden `q`,
      `currency`, `view` and `select` and an "Apply" button;
      a selected day or range is replaced by the chosen month. A `<style>` in it hides the Wallet / Type / Category
      chips and the Month chip's popover button (`data-needs-js`); the Month chip's ‹ › links stay, and in place of
      its button a `<noscript>` link with the same label (`#no-script-month`, the id of the form's Month select)
      jumps to that select.
      **Month stepper**: when the view is a single month (not all time, a range or a single day), the Month chip is
      one bordered control with a ‹ link before and a › link after it (plain `next/link`s, `scroll={false}`,
      `aria-label` "Previous month, October 2026 ([)" / "Next month, December 2026 (])", also the `title`), all
      through `monthHref` (other filters and currency kept, page dropped). Next is not capped at the current month;
      there is no ‹ at `FIRST_PERIOD_MONTH` (1901-01).
      The label still opens the popover.
      **This month**: whenever the view is not the current month (another month, all time, a range or a day), an
      accent text link "This month" (`title` "This month (T)") follows the Month chip: `monthHref(params, thisMonth)`,
      so the other filters stay and the date range, day and page go.
    - **Month links at the end of the list** (`MonthLinks`): in a single-month view, on the last page (or the only
      page) of a non-empty list, `<nav aria-label="Months">` with secondary buttons "‹ October 2026" and "December
      2026 ›", and between them a ghost "This month" when the month shown is not the current one; the row wraps on a
      narrow phone. An empty month's empty state offers "‹ previous", "All time" and "next ›". The neighbours come from
      `neighbourMonths(params, month, thisMonth)` (`list-params.ts`), whose `prev` is null at `FIRST_PERIOD_MONTH`
      (1901-01): no "‹" link, `[` key or previous button there.
    - **Keyboard** (`MonthStepShortcut`, client, part of `FilterChips`, renders nothing): `[` = previous, `]` = next
      month, `T` = back to this month, through `monthStepShortcut(event)` (`lib/shortcuts.ts`; same guards as
      `isNewEntryShortcut`, but AltGr and a Mac's Option, with which many layouts write the brackets, are no modifiers). They step from the month the filter row shows, so quick presses add up like quick picks.
      `[` / `]` are off when the view is not a single month, `T` when it is already the current month; all are off while
      a modal dialog is open or a row is open for editing.
    - **Day strip** (`DayStrip`, server): shown when `stripMonth(view)` is a month — the month in view, or the month
      of a single selected day (`from = to`) — and the list is not empty or a day is selected (no strip for all
      time, other ranges or a month with no entries). Currency: the filtered wallet's (no switch then), else
      `?currency=` / `pickDefaultCurrency` through `resolveOverviewCurrency` with a `CurrencySwitch` under the same
      rule as the Overview. **Converted view**: without a wallet filter and with a wallet (archived included) in
      another currency, `ConvertSwitch` ("All in EUR · EUR only" + "Rates") sits next to the currency switch;
      "All in" (default) passes `convert` = `getConversion(userId, previous month's first day, month end)` and the
      `ConversionNotes` line sits under the heading; `?view=only` (in `ListParams.view`, kept by `listHref`, the
      no-JS form and the search form, dropped from the CSV export link) counts only that currency. With a wallet
      filter there is no conversion (one wallet, one currency).
      `getMonthTimeline(userId, { month, currency, walletId, categoryIds, tagIds, minAmount, maxAmount, convert? })`; the type and
      search filters do not apply (it always shows expenses); the wallet, categories, tags and amount range do (`walletId`,
      `categoryIds`, `tagIds`, `minAmount`, `maxAmount`), a wallet that does not exist included: nothing, like the list.
      `DayBars` 48px tall (72 with a cap), scaled with
      `pickScale` (one huge day capped, labelled with its amount), days after today `future`, inside a
      `role="group"` labelled "Each day of November 2026: select a day to list only that day"; each bar links to
      `dayHref(…, date)` with the `aria-label` "3 November: €64.20 spent"; with a selected day that bar is the
      accent (`aria-current="date"`, label "… Shown; select to show the whole month") and links back to the month,
      and the heading line reads "€64.20 on 3 November" with a "Show all of November 2026" link. Axis labels as on
      the Overview (`axisTicks`). Title "Spent per day · EUR", then "€1,531.44 in November 2026".
      **Hit areas**: as links the bars have no grid gap; each link fills its column and the full bar-row height (48px)
      and the visible 2px / 5px gap is an inset of the bar inside it, so the targets tile the row (about 10 × 48px
      each at 375px). With a day selected, a capped day's label pill is muted (`bg-border-strong text-foreground`)
      like its bar, unless the capped day is the selected one. **Phones** (below `sm`): under the axis a native
      `<details>` "Pick a day" (`DayPicker`) opens a Monday-first `<table>` calendar of the month (weeks with none of
      its days dropped, weekday `<abbr>` headers) whose day links are 44px tall and up to 44px wide, with the bars'
      hrefs, `aria-label`s and `aria-current`; the selected day in the accent, days after today muted, today
      underlined, a small dot on days with spending.
    - **List** (`DayList`, server, inside `InlineEditProvider` + `ExpandableList`): `groupByDate` over the page's
      items; one 18px card per day: an `<h2>` with `dayHeaderLabel(date, today)` ("Today · Sunday 8", "Yesterday ·
      Saturday 7", "Tuesday 3" in today's month, "Tue 3 Nov" in today's year, "Tue 3 Nov 2025") and on the right
      `dayNetLabel` of `listDayTotals(userId, filters, datesOnThisPage)` ("-€133.85 · -lei 118.50 · -$15.99"; a day
      whose transfers cancel out shows "€0.00"), muted. Rows (`ExpandableRow`): kind dot, the category's colour dot
      (`GroupDot`, 8px, decorative, from `TransactionView.categoryColor`) when it has one, `transactionLabel`, "note ·
      wallet" muted, the signed amount bold (income `text-income`, expense `text-foreground`, transfers
      `text-transfer`) and, for a cross-currency transfer leg, the other leg's amount small and muted under it. Each
      row also has a `<noscript>` "Edit <label>" link to its edit page. `PAGE_SIZE` stays 50. An entry with tags shows
      them after "note · wallet" on the same line (`TagPills`): the first as a small `bg-surface-muted` pill (two from
      `sm`), each at most 7rem wide and truncated, the rest as "+N"; the pills are `aria-hidden` and a visually hidden
      "Tags: a, b, c" carries the whole list (so it is part of the row button's name).
    - **In-place editing** (`InlineEditPanel`, client): `EntryForm variant="inline"` — no card, no `mode`, a 56px
      amount box with a 32px number, `space-y-4`, element ids prefixed `edit-<rowId>-` (names unchanged) so they
      cannot clash with the Add dialog opened over the list. A transaction keeps the edit page's Expense / Income
      switch; a transfer row (either leg) edits the whole transfer (From / To / Sent / Received, no switch). Wallets:
      active plus the archived ones the entry uses. The footer sits outside the form: Delete
      (`ConfirmDeleteForm`, danger text, `confirm()`, the delete action redirects back to the list URL) and "Open as
      page" (the edit page with `returnTo`) and **"Duplicate"** (`/transactions/new?from=<the row's id>` with `returnTo`;
      a transfer row passes its own leg) on the left, Cancel and Save (`form=`) on the right. Wallets, categories,
      today, the zone, the list URL and the user's id (for the draft keys) reach every panel once through
      `InlineEditProvider`.
      On `ok` the row closes, focus returns to its button, the message is announced and `router.refresh()` runs, also
      when the save moves the entry to another day or out of the list (the form hears of it from the action itself,
      before the refreshed list takes the row away); errors show inline and focus the first invalid control. What is
      typed in the row while the save runs keeps it open, with the rest of the fields as saved. An answer
      that comes once the row has been closed (Cancel, another row opened) leaves what is open and the focus alone; a
      refusal is then said under the row it is about ("The expense of 20.005 was not saved. Enter a valid amount in EUR
      (up to 2 decimals)."), or over the page when the row is gone (another month).
      **Focus** (`ExpandableRow`): opening a row by its button moves focus to the panel's first control (a radio
      group's checked option: the Expense / Income switch; a transfer's From). Each row button carries
      `data-expandable-row=<id>`. When a row that is open or holds the focus leaves the DOM (Delete; a Save that
      moves the entry to another page or month) and focus has fallen to `<body>` on the same pathname (and the same
      query, unless a Delete or a Save took the row away: another month or filter is another list, and nothing is said
      or focused then), focus goes to `pickFocusTarget(focusCandidates(order, id))`: the same row if it came back
      (moved to another day), else the
      next row, else the previous one, else the first row of the page of the list that has taken its place (the only entry
      of the last page was deleted; it waits up to three seconds for that page), else the list heading
      (`[data-list-heading]` — the wallet page's "Entries in
      …" — else the page's `<h1>`, given `tabindex=-1`). A polite live region outside React then says
      "<notice> Focus is on the next entry." / "… The list is empty." — the notice is "Expense deleted." /
      "Income deleted." / "Transfer deleted." (set by `ConfirmDeleteForm`'s `onConfirmed`), "<save message>. It is no
      longer in this list." or, for an entry that went for another reason, "That entry is no longer in this list.".
    - **Selection mode** (`?select=1`; `components/transactions/bulk-edit.tsx`, `transactions/bulk-actions.ts`,
      `src/server/bulk.ts`, `src/lib/bulk-result.ts`): the day list's rows become `<label>`s around a checkbox
      (`name="ids"`, value the row's id, `form="bulk-edit"`: the bar's form, since forms cannot nest and the rows are
      outside it) and the row summary, so each box is named by its row; no row opens in this mode. Above the list a card
      `<section>` "Bulk edit · 3 of 50 shown selected" (accent border; sticky from `sm`) holds the `<form id="bulk-edit">`:
      "Select all shown" / "Clear" (buttons with JavaScript; without it links to `?select=page` / `?select=1`), when the
      filtered result is larger than the page a checkbox "Select all N matching entries (every page, not only the 50
      shown)" (`scope=all`), then Action (`op`: Set category · Add tag · Remove tag · Delete; default Set category), its
      field — Category (active categories, grouped by kind), "Tag to add" (text with a `<datalist>` of the user's tags),
      or "Tag to remove" (select) — and Apply ("Delete…" for Delete). Without JavaScript all three fields show, labelled
      "(for Set category)" etc. Hidden fields say which list is meant: `list` (its query string), `group` (the wallet
      group it is narrowed to, empty for All) and `thisMonth` (the month a list without one shows). The selection
      belongs to that list: `BulkEditProvider` is keyed on the group and the list's URL without the page, so another
      filter, month or group starts over, while "all matching" goes with the user through the pages. With JavaScript the
      form posts through `startTransition` (React does not reset it, so a refused action keeps the ticked boxes);
      without it the page
      rendered from the action's state ticks them again (`selectedIds`).
      `bulkEditAction(prev, formData)` → `BulkState` (`FormState & { confirm?: { entries; transfers; all };
      selectedIds? }`): `requireUser`; the target is the ticked ids, or with `scope=all` the `list` parsed with
      `parseListParams` + `listFilters` (the month in `thisMonth`) + the wallet group in `group` — what the list on
      screen was made with, whatever another tab has selected since; a missing field stands for the current month and
      the selected group, and one that cannot be read refuses ("This list can't be read any more. Reload the page and
      select again."), as an invalid amount bound does ("Fix the amount filter first: …"). **Delete always asks first**:
      without `confirmed` it returns `confirm` with `previewBulk`'s counts, shown in the bar as a `role="group"`
      "Confirm delete" (its heading takes focus): "Delete
      12 entries and 3 transfers? Each transfer goes with both of its sides (6 rows). There is no undo: download a backup
      on the Data page first if you may want them back." + "Go to Data", a danger "Delete 12 entries and 3 transfers"
      (posts `confirmed=<entries>:<transfers>`) and Cancel (`intent=cancel`). It shows only while the selection is the
      one it was asked about: other ticks or another page's rows take it away. The delete runs with those counts as
      `expected`; a target changed since gets a new confirmation with "The selection has changed since you confirmed…".
      Errors land on `op`, `categoryId`, `tagName`, `tagId` or the form message ("Tick at least one entry first, or choose
      all matching.", the upper bound), values and the selection echoed; focus goes to the confirmation, the first
      invalid control or the message. On success: `revalidatePath("/", "layout")` and a redirect to the list without
      `select`, page 1, plus `done=<outcome>` (`encodeOutcome`: only numbers and ids, e.g. `c.4.42.0.0.3`). The page
      decodes it (`decodeOutcome`) and shows **the result line** above the list (`BulkResult`, `role="status"`, takes
      the focus on mount): "Moved 42 entries to Groceries; 3 transfers skipped.", "Moved 1 entry to Groceries; 2 were
      already in it; 1 income entry skipped.", "Deleted 2 entries and 1 transfer (both sides of each transfer).",
      "Added “trip” to 3 entries; 1 already had it; 2 entries skipped (already at 10 tags).", "Removed “trip” from 4
      entries; 1 did not have it." (`describeOutcome`; names looked up by the page). The shortcuts (N, `[`, `]`, T) still
      work while a row's checkbox has focus (`lib/shortcuts.ts` lets a checkbox through, except inside a modal).
    - **Empty states**: no wallets / no transactions at all in the selected group (as before; with a `wallet` filter in
      any group, since the filter wins over it); a month with nothing in it and no other
      filter: "Nothing in December 2026." with "‹ November 2026" and "All time" buttons; otherwise "No matching
      transactions" + "Clear filters". The chip row shows whenever the user has any transaction.
- **/wallets** — header with "+ New wallet" (a link to the `/wallets/new` page). With a wallet group selected only its wallets show;
  with All and two or more groups the cards sit under one heading per group (by position, with the group's colour
  dot), and a "Groups" card (order, rename / colour, moving several wallets in, archive, delete, "New group", which
  can take wallets too) plus, with All, a closed "Archived
  groups" section close the page. Active wallets grouped by currency: a group heading
  (code, currency name, group total) over a grid of cards — name, entry count, balance today, this month's change
  (coloured), "€… projected after later entries" when future-dated entries change it, and a small line of the
  balance through the month (flat and muted when nothing changed). Cards link to `/wallets/<id>`. Below, an
  "Archived" list (name, currency, entry count, balance today, an Unarchive button).
- **/wallets/new**, **/wallets/[id]/edit** (pages; dialogs until 2026-12-09, see "Dialogs") — name; currency (new only): buttons for the pinned common
  currencies plus a "type a code" field with suggestions over the full list, and a line saying it cannot be changed
  later; starting balance (the currency's symbol/code beside a large input, may be negative; hint as now). Edit
  shows the currency as fixed text and an Archive / Unarchive section; Delete appears there only when the wallet
  has no entries.
- **/wallets/[id]** — breadcrumb "Wallets / <name>". A header card: name + currency pill, balance (large), "started
  with <initial balance>", buttons Expense / Income / Transfer (open the Add dialog with `?wallet=<id>&kind=…`) and
  a "⋯" menu (Edit → dialog, Archive/Unarchive, Delete when empty). The card also holds the **month chart** for
  this wallet (`?month=`, default current): the balance as a line, and per day a bar of money out (accent) or in
  (`--income`), transfers included. Then four cards: In this month, Out this month, Started the month at, Entries
  (this month · in total). Then the month's entries grouped by day, each day header showing **"Balance after
  <amount>"**, rows editable in place as on /transactions, and a link "Open in Transactions"
  (`/transactions?wallet=<id>&month=…`). Archived wallets show a notice instead of the add buttons.
- **Wallet screens, as built (step 5):**
  - **/wallets** (`page.tsx`, `components/wallets/wallet-cards.tsx`): `PageHeader` "Wallets" with the primary
    "+ New wallet" pill. The wallets come from `listWallets(…, { balanceOn: today })`: every balance on the page is
    the balance at the end of the user's today. Groups follow `listUserCurrencies` (active wallets, by code): an
    `<h2>` with the code (15px/800) and `currencyName` (muted), the group's total balance (the sum of its cards'
    balances) on the right (`text-expense` when negative),
    then a `<ul>` grid `repeat(auto-fill, minmax(min(100%, 320px), 1fr))`. A card is one link to `/wallets/<id>`:
    name, `entryCountLabel` ("27 entries" / "1 entry" / "No entries yet"), the balance (28px/800, `text-expense` when
    negative), `changeLabel` of `getWalletMonth(…, currentMonth).inMinor − outMinor` ("+€2,890.90 this month" in
    `text-income`, negative in `text-expense`, "No change this month" muted), when the wallet's future-dated entries
    change its balance (`laterChangeMinor` ≠ 0) "€487.66 projected after later entries" (13px, muted;
    `projectedLabel`), and a 120×40 `aria-hidden` SVG
    polyline (`sparklinePoints`: the opening balance, then each day's closing so far, spread over the whole width and
    scaled to their own min / max; `text-income` / `text-expense` by the change, `text-foreground` when the month
    moved but netted to zero, and a flat middle line in `text-border-strong` when no day moved the balance).
    **Archived**: a muted `<h2>`, then one card of rows — the name (a link), "EUR · 18 entries · hidden from Overview
    and pickers" (plus " · €… projected after later entries" as on a card; the same in "Archived groups"), the
    balance (muted) and an Unarchive secondary pill (`unarchiveWalletAction`, no confirm). No
    wallets: the empty state as before; only archived ones: "All your wallets are archived…" (with a group selected
    "Every wallet in <name> is archived…") above the Archived list; only wallets of archived groups, which that list
    does not hold: "Your wallets are all in archived groups. Unarchive a group below or create a new wallet."
    `WalletCard` / `WalletRow` were removed.
  - **/wallets/[id]** (`[id]/page.tsx`, `components/wallets/{wallet-month-chart,wallet-menu}.tsx`): a breadcrumb
    `<nav aria-label="Breadcrumb"><ol>` "Wallets / <name>" (`aria-current="page"`). The header card (20px radius):
    `<h1>` name (22px/800), the currency pill (`bg-surface-raised`, `title` = currency name), an "Archived" pill
    when archived; the balance at the end of today (`getWallet(…, { balanceOn: today })`: entries dated later left
    out, the same number as on /wallets and the Overview; 36px, 44px from `sm`, /800, `text-expense` when negative;
    `headlineAmountClass` as on the Overview);
    "Balance today · started with <initial balance>", and, when entries dated after today change it, "€… projected
    after the entries dated later" (`balanceMinor + laterChangeMinor`). On the right: Expense / Income / Transfer secondary pills with the kind dot
    (`bg-expense-dot` / `bg-income` / `bg-transfer`) linking to `/transactions/new?wallet=<id>&kind=…&returnTo=<this
    page>` (the dialog ignores `returnTo`; the no-JS full page returns here), and the "⋯" button
    (`aria-haspopup="menu"`, "More actions for <name>") opening a `Popover role="menu"`: "Edit wallet" (link to
    `/wallets/<id>/edit`, a page), "Reconcile balance" (link to this page with `reconcile=1`, keeping `?month=`;
    not offered for an archived wallet or one in an archived group), Archive (confirm) or Unarchive, and "Delete
    wallet" (confirm, danger text) when `transactionCount === 0`; each `role="menuitem"`, 44px tall. Opening focuses the first item; Up / Down
    wrap, Home / End jump (`nextMenuIndex`); Escape and Tab close as any `Popover`; Archive / Unarchive close the
    menu on success, Delete redirects to `/wallets`. The page renders `<AddButton href="/transactions/new?wallet=<id>"
    />` unless archived. Archived: a muted notice ("… Unarchive it from the ⋯ menu to use it again.") replaces the
    three pills, and the shell's default Add button stays.
    **Reconcile balance** (`components/wallets/reconcile-form.tsx`, `reconcileWalletAction` bound to the wallet on the
    server): with `?reconcile=1` (ignored for an archived wallet or group) a `<section>` "Reconcile balance"
    (`bg-surface-open`, 16px radius) opens in the header card under the header row. A line explains that the
    difference becomes one entry in "Balance adjustment", dated that day, editable like any other. Fields: "Actual
    balance" (`actualBalance`, `inputMode="decimal"`, hint "In EUR, up to 2 decimals. May be negative (use ±).", with
    the starting balance's "±" toggle, `SignToggle`, left of the input) and
    "As of the end of" (`DatePicker` `date`, default and `max` = the user's today). Under them a polite live line:
    "Tracked balance at the end of today: €987.66." (or "of 10 Nov 2026") and, once the amount parses, "This adds an
    expense of €12.40." / "This adds income of €5.00." / "The balance already matches. Nothing will be added."; the
    tracked balance for any date comes from `listWalletClosingBalances` (loaded only while the panel is open) through
    `balanceOnDate`. Buttons: Close (a link to the page without `reconcile`) and "Record adjustment" (primary,
    "Recording…" while pending); stacked full width on phones. Opening focuses the balance input (also when the menu
    item is chosen with the panel already open); Close and Escape (not while the date picker is open) go back with
    `router.replace` and focus the ⋯ button (`id="wallet-menu-<id>"`). The action follows the usual pattern
    (`parseReconcile`: an empty or unparseable amount → `fieldErrors.actualBalance`, a bad date → `fieldErrors.date`,
    values echoed; the fields remount on every result and focus the first invalid one), calls `reconcileWallet` with
    `todayInZone(user.timeZone)`, revalidates `("/", "layout")` and returns `{ ok: true, message, values: { date } }`:
    the panel stays open with a `role="status"` confirmation ("Added an expense of €12.40 on 25 Nov 2026 in “Balance
    adjustment”. The balance on that day is now €975.26." / "The balance already matches €50.00 on 25 Nov 2026.
    Nothing was added.") and empty fields; for a date outside the month shown it adds a link "Show October 2026".
    Without JavaScript the form posts and the page renders the confirmation (the date is then today).
    **Month chart** (inside the header card, under a divider): "Balance through November 2026" and the
    `MonthSwitcher` (`basePath=/wallets/<id>`; `?month=` invalid → current, later than the current month → clamped to
    it). `WalletMonthChart`: legend Balance · Out · In (its `title` says the scales differ), a 160px (220px from
    `sm`) box with **stacked** bars — one column per calendar day, money out at the bottom (accent), money in on top
    (`--income`) via `DayBar.base`, transfers included; days after day N are `future` stubs (`walletBars`). Bar scale:
    `pickScale` over each day's in + out, divided by 0.6 as on the Overview; one huge day is capped with the label
    "In €4,200.00" / "Out €1,150.00" (its larger side), the pill coloured by that direction (`cap.tone`: In
    `bg-income`, Out `bg-expense`, both `text-surface`). Line: `RunningLine` of `days[].closingMinor` (foreground),
    starting on the left edge at `openingMinor`, scaled by `balanceRange` (min / max of the opening and closings ±
    15% of the range; a flat month gets ±10% of its size, at least ±100 minor, so it is drawn mid-box); it stops at
    day N. Axis labels as on the Overview (`axisTicks`). Text alternative: the line's `aria-label` ("Balance of ING
    Current in November 2026: €5,403.86 at the start, €7,864.71 on 9 Nov; lowest …, highest …. €1,764.14 out and
    €4,224.99 in over the month. Bars show …") and a `sr-only` table Day / Out / In / Balance after for days 1..N.
    **Cards** (two columns on phones, four from `lg`): "In this month" (`income` tone when > 0), "Out this month",
    "Started the month at" (sub "Up / Down €… since", "No change so far"; the change is the last closing − the
    opening), "Entries" (`entryCount`, sub "this month · 27 in total"). For a past month: "In during October", "Out
    during October", "Started October at" (sub "… over the month"), "in October · 27 in total".
    **Entries**: "Entries in November 2026" with "Open in Transactions" (`/transactions?wallet=<id>&month=<month>`),
    then `listTransactions(userId, { walletId, month, limit: 200 })` in `InlineEditProvider` (all wallets, archived
    flagged; `returnTo` = this page with its month) + `DayList showWallet={false} aside=…`: each day's header shows
    `walletDayAside`: `balanceAfterLabel(closing)` from `getWalletMonth.days`, and for a future-dated day (after
    today) the projected balance from `projectedDays`, "Balance after €… · projected". The "Entries in …" `<h2>` is
    the list heading (`data-list-heading`) that focus falls back to when the last entry is deleted. There is **no pagination** on this page: past 200 entries in a month a line says
    "Showing the latest 200 of N entries…" with a link to Transactions. An empty month: "No entries in November
    2026." in a card.
  - **Wallet form** (`components/wallets/wallet-form.tsx`, `new/new-wallet.tsx`, `[id]/edit/edit-wallet.tsx`; a
    page in a `max-w-xl` card, no dialog variant since 2026-12-09): `createWalletAction` / `updateWalletAction`
    revalidate `/`, `/wallets` and the wallet's page and redirect to `/wallets/<id>`; a posted `mode` field is
    ignored. Cancel is a link (`/wallets` for a new wallet, the wallet's page for an edit). The fields remount after every result (keyed on the state) with
    the echoed values; after an error focus moves to the first `aria-invalid` control. The footer sits outside the
    `<form>` (submit with `form=`), so the edit variant's Archive section (its own forms) can sit above it.
    **Fields**: Name (`Input`, 60 max). Currency (create): a muted heading labelling a `PillPicker name="currency"`
    of the `PINNED_CURRENCIES` (codes; `title` = name), then "Another currency" — an `Input name="currency"` (3
    characters, upper-cased as typed, `list` = a `<datalist>` of every currency, option text = its name) — and "This
    can't be changed once the wallet exists." Both controls post `currency`; the action takes
    `chosenCurrency(formData.getAll("currency"))` = the last non-empty value, trimmed and upper-cased, and the text
    input comes after the pills, so a typed code wins (the no-JS rule). With JavaScript typing a code also unchecks
    the pills (they remount with nothing selected) and choosing a pill clears the code, so one value is posted. The
    echoed currency re-checks its pill when it is pinned, else refills the code; an invalid typed code carries the
    error on the input (else on the pill group). Validation stays server-side (`isValidCurrency`). Starting
    balance: `BigAmount name="initialBalance"` (not required; empty = 0) with the chosen code beside it ("—" until
    there is one) and the hint "In CHF, up to 2 decimals. May be negative (e.g. a credit card; use ±). Leave empty
    for 0." The box starts with a "±" toggle (`BigAmount signToggle` → `SignToggle`, `components/ui/sign-toggle.tsx`;
    on create and edit): a 44px `aria-pressed` button named "Minus sign" (`aria-controls` the input) that adds or
    removes the input's leading "-" (`toggleSign` in `lib/amount-sign.ts`; ASCII or U+2212 counts as a minus) and
    follows what is typed. Its `pointerdown` is prevented so a tap leaves focus, and the phone keyboard, in the
    amount. The input keeps `inputMode="decimal"`. It may be controlled (the reconcile panel's is): the toggle writes
    through the prototype's `value` setter and fires `input`, which React takes for typing.
    **Edit**: the currency as fixed text in a muted box ("EUR · Euro", "A wallet's currency can't be changed."), the
    starting balance, then a muted section "Archive" with the explanation ("An archived wallet is hidden from the
    Overview and the pickers; its entries stay, and you can unarchive it at any time.") and Archive (confirm) — or
    "Archived" + Unarchive — plus "Delete wallet" when the wallet has no entries. Archiving keeps the form
    open (the section turns into Unarchive); Delete redirects to `/wallets`.
- **/transactions/new** (dialog; also the target of every Add button) — a type switch Expense / Income /
  Transfer; then
  - Expense / Income: a large amount input with the currency of the chosen wallet beside it ("EUR · from Cash");
    category as a row of pill buttons (radio group, the kind's categories, plus "Manage" linking to /categories);
    wallet as pill buttons (active wallets).
  - Transfer: From → To (selects), "Sent" and — only when the currencies differ — "Received", with the line
    "Different currencies, so enter what actually arrived. No rate is applied for you."
  - Date as pills "Today" / "Yesterday" / a calendar button opening the `DatePicker` popover; a note field.
  - Expense / Income being created: a "Repeat" row (Never by default; see "Recurring entries" → Screens).
  - Expense / Income (create and edit, every variant): a Tags field after the note (see "Tags" → Screens).
  - Footer: "Keep open for another" checkbox (on success the form clears amount and note and stays open), Cancel,
    and the submit button ("Add expense", "Add transfer"; Enter submits). `?wallet=` / `?kind=` preselect. In the
    dialog, from `sm` the footer is pinned to the bottom of the scrolling body (`sticky`), so the submit button is in
    view however long the form is; on a phone it scrolls with the form.
  - `?from=<transaction id>` ("Duplicate", dialog and full page; wins over `kind` / `wallet`): the form starts from that
    entry of the user's — kind, wallet, category, amount, note and tags; for a transfer leg its transfer's From, To, Sent
    and Received — with **today's** date (`duplicateInitial` in `transactions/form-options.ts`). An archived wallet or
    category is not preselected (the form's usual default applies, From and To never the same wallet), and an amount
    comes along only when the wallet the form shows instead has its currency (¥1,200 is not €1,200). Repeat stays Never
    (the rule is never copied). A copy keeps no draft and shows none (below). Another user's or a missing id is
    ignored: the empty form shows.
  Server Actions, field names and services are unchanged; the form still posts `walletId`, `categoryId`, `amount`,
  `date`, `note` (and the transfer fields), so the pills are radio inputs with those names.
  - As built (step 6): one `EntryForm` (`components/transactions/entry-form.tsx`) with `variant: 'page' | 'dialog'`
    serves the dialog (`NewEntry variant="dialog"` from the intercepted route), the full page and both edit pages;
    it also takes `today` (the user's, `todayInZone(user.timeZone)` on the server, so the pills are in the account's zone
    and render the same on server and client) and `timeZone`.
    **Dialog variant:** no `Card`; its element ids are prefixed `add-` (the `idPrefix` default for the dialog; names
    unchanged), since the Add button and N open it over any page, the full edit pages (entry, transfer, repeating
    entry) included, whose forms use the plain ids; posts a hidden `mode=dialog`. With it `createTransactionAction` /
    `createTransferAction` call `revalidatePath("/", "layout")` and return `{ ok: true, message }` instead of
    redirecting — `message` is "Added €12.40 to Food" or "Moved €20.00 from Cash to Revolut USD", formatted on the
    server. On `ok`: with "Keep open for another" checked, amount, Received and note are emptied (also the ones a
    copy came with), Repeat goes back to Never (every 1, no end), the rest stays (the tags also over a transfer entered
    in between), focus goes to the amount unless another control of the form has it, and the message shows in a
    `role="status"` line in the footer (empty while a save runs, so that the same words twice in a row are said twice);
    unchecked, it closes the dialog (`useCloseDialog`) and, on the `popstate` that
    follows, calls `router.refresh()`. **The next entry may be typed while the save runs:** with "Keep open" on, the
    amount is focused and selected as the form is sent, so typing replaces it, and what the person changed since
    (`onInput`) is neither emptied nor loses the focus; it can be sent once the first is saved, whichever kind; the
    status line confirms the last save, whichever kind is shown by then. **A refusal that comes when
    the user has gone on** (a field changed since the form was sent, the kind switched, the focus moved to another
    control) takes no focus and names the entry it is about, as it was sent: "The expense of 12.34 was not saved. Choose
    a category." It stands in a list at the top of the form that
    stays in view while the form scrolls (`sticky`), **until it is dismissed**: the entry is not stored, and with "Keep
    open" the next one takes its place in the fields. The next save does not end it (without "Keep open" it does: that is
    the same entry again). When the form goes, one that nobody has dismissed is said under its row or over the page. The
    fields changed since are not marked with what was wrong with their older values, and once another entry is sent no field
    is. The footer (status line,
    checkbox, Cancel, submit) sits outside the `<form>`; the submit joins it with `form=<id>` (Enter in a field still
    submits) and shows the pending state from `useActionState`. **Page variant** (full page, edit pages): a `Card`,
    Cancel links to `returnTo`, the actions redirect as before; the edit pages keep Delete in their header.
    **After a failed action nothing in the form changes**: React's reset of the form is cancelled (`onReset`), and
    focus moves to the first `aria-invalid` control (the checked or first radio of a pill group; not when the user has
    gone on, above); with a message only,
    that is scrolled into view, and focused when nothing else is. The result is handled in a layout effect, once, in the
    commit that brings it, so an Enter that is held down cannot save an entry twice. The choices kept in React state
    (kind, wallet, category, the transfer's From / To, date, Repeat) and the text fields' defaults start from the
    result's echoed values when the first render already carries one — the server render after a refused save without
    JavaScript — else from the draft (below), else from `initial`.
    **No answer** ("Answers that come late, or not at all" above; also for "+ New category"): the page behind the form is
    refreshed once the form is closed (or had been before). After "+ New category" it is refreshed under the open form,
    so that a category that was stored gets its pill. When only a reload helps, the form keeps a draft for it (also when
    "+ New category" got that answer).
    **Before the scripts run** the full pages can be used already: what was chosen and typed by then counts (the form
    reads its own fields once on mount), also what the browser restores after Back. The type switch then changes no
    fields, so an entry sent as another kind than the fields it was typed into is refused by both create actions (a
    `kind` of the other sort: "The page was still loading. Check the entry and save it again.") and comes back as the
    kind that was chosen, with the wallet that was chosen (a transfer's From, and back).
    **An open form belongs to the link that opened it** (`key` in `new-entry.tsx`: "from-<id>" or "new"): it is not made
    anew when the entry it copies is deleted meanwhile. **Over midnight** (`timeZone`, `useToday`; see Auth → "Today")
    the date of an Add form that nobody has begun moves on to the new day; an entry that is half typed (also one that came
    back as a draft), that was sent and not saved, or that is edited, keeps its date, which the pills then call
    "Yesterday".
    **Layout:** type switch = `Segmented` `name="kind"` (the transaction edit page offers Expense / Income, the
    transfer edit page no switch). Without JavaScript a radio cannot swap the fields, so on the full pages (`kindHrefs`, built by
    `kindSwitchHrefs` in `transactions/form-options.ts`) the `Segmented` is hidden (`noscript:hidden!`; its checked
    radio still posts `kind`) and a `<nav aria-label="Type">` of links drawn like it shows instead
    (`hidden noscript:grid`, the current kind `aria-current="page"`): `/transactions/new?kind=…`, or
    `/transactions/<id>/edit?kind=…` (the edit page takes `?kind=expense|income` as the starting kind and then drops the
    stored category, which belongs to the other kind). The links keep the page's other parameters, `returnTo` only
    through `safeReturnTo` (left out when it is the default), and drop `from` (Duplicate), which would win over the
    kind; what was typed is not carried. The amount is a 72px-tall box with a 44px (48px from `sm`) extrabold
    `tabular-nums` input and the currency text beside it (`<id>-currency`, in the input's `aria-describedby`):
    "EUR · from Cash" for expense / income, the bare code for Sent / Received. Category: muted heading (the group's
    `aria-labelledby`), `PillPicker name="categoryId"` keyed on the kind (a category with a colour shows it as a
    round dot before its name in the pill, `CategoryOption.color`), then two dashed pills after the pills (so
    Tab reaches them after the group): "+ New category" and the "Manage categories" link. With no category of the
    kind the pills are replaced by "You have no expense categories yet. Add one to record an expense." (the two
    dashed pills stay; there is no submit). Wallet: `PillPicker name="walletId"` of the active wallets
    plus an archived one the entry already uses ("Old card (archived)"); categories likewise — the active ones plus an
    archived one the edited entry already has, named "Food (archived)" (`categoryOptions(userId, keepIds)` /
    `toCategoryOptions` in `transactions/form-options.ts`; `CategoryOption.archived`; the inline row editors get
    every category and `InlineEditPanel` keeps only its own entry's archived one). Transfer: From → To selects (the arrow
    from `sm` up), Sent and Received side by side from `sm`, stacked below it, the no-rate line under them. Date:
    "Today" and "Yesterday" are `aria-pressed` buttons in a `role="group"` labelled "Date", followed by the
    `DatePicker` (controlled, owns the field posting `date`) drawn as a third pill: "Other date" with a
    calendar icon, or the date itself (selected style, neither pill pressed) when it is neither today nor
    yesterday. Without JavaScript the three pills are hidden (`noscript:hidden!`) and the picker's native date input
    ("Date") takes their place, so an entry can be dated (or re-dated) without scripts. Note: one `Input` (`name="note"`, placeholder "Note (optional)", `maxLength` 500, `sr-only`
    label). Tab order: type → amount → category → + New category → Manage categories → wallet → Today → Yesterday
    → calendar → note → footer.
    **+ New category** (`NewCategoryInline`, `components/transactions/new-category-inline.tsx`; every variant): the
    pill opens a name field (`<idPrefix>newCategoryName`, `sr-only` label "New expense category name", `maxLength`
    40, no `name`, so the entry form never posts it) with Add and Cancel; it lives inside the entry `<form>` and has
    no form of its own. Enter adds (and does not submit the entry), Escape cancels (marked handled, so the dialog
    stays open) and focus goes back to the pill. Add calls `createCategoryFromEntryAction` (in
    `transactions/actions.ts`; fields `kind`, `name`; `requireUser`, `createCategory`, errors through
    `serviceErrorState` so they land on `name`; on success `revalidatePath("/", "layout")` and `{ ok, message,
    category: { id, name, kind } }`) inside a transition (Add shows "Adding…"). An error shows under the field
    (`FieldError`, `aria-invalid`) and focus returns to it, unless another field of the form has it by then. On success
    the field closes, the new category is added to the form's list (kept in state, deduped by id against the refreshed
    props), selected unless another pill has been chosen since (the picker remounts with it checked), and the checked
    pill takes the focus if nothing else has it. Cancelled, or with the kind switched, while it is being added, it only
    joins the list.
    The action is an `EntryForm` prop (`categoryAction`, default the real action).
    **Manage categories keeps a draft:** when the link navigates in this tab (`onNavigate`, so not when it is opened in
    a new one), `saveEntryDraft(draftKey, kind, form, now, stored, asked)` (`components/transactions/entry-draft.ts`)
    writes `{ kind, values, savedAt, stored, asked }` to sessionStorage under `entry-draft:<draftKey>` — `values` are the
    posted `amount`, `receivedAmount`, `walletId`, `categoryId`, `fromWalletId`, `toWalletId`, `date`, `note`, `tags`,
    `frequency`, `interval`, `endDate`, emptied ones included; `stored` is the entry as it was when an edit form opened;
    `asked` is what the Add form was opened for, below. The next
    form with that `draftKey` takes it (reads and removes) through `sanitizeDraft` — a kind the form offers, wallets
    that are in its list, a category of the draft's kind that still exists, `YYYY-MM-DD` dates, a frequency other than
    Never, strings of at most 500 characters (the tags 1000), at most an hour old, and made on the same `stored` values
    the entry has now; anything else is dropped (field by field, or the whole draft). An amount goes with its wallet: with
    that archived meanwhile, the form would show it in another wallet's currency. A form that mounts in the browser (the
    dialog, an open row, a page reached by a link) starts from it, so focus lands as in any other opening; a page the
    server rendered applies it once the scripts run. **A form opened for one kind** (`?kind=`: the Expense, Income and
    Transfer links of a wallet page) takes only a draft made in a form that was opened the same way (`asked` =
    "<kind>:<wallet>"); any other one stays where it is for the next form opened without a kind (N, Add). **A draft made
    while a save was running** goes when that save has gone through (`draftWasSaved`), or the saved entry would be
    offered once more; what was typed for the next entry since stays. Keys, each starting with the user's id, since the
    storage outlives
    signing out: the Add form, dialog and full page alike, `<user id>:new` (none for a copy); the expense / income edit
    page `<user id>:edit-<id>`, the transfer's `<user id>:transfer-<id>`; the inline editor `<user id>:edit-<row id>-`;
    no key, no draft. Every storage access is
    in `try/catch`: without storage the link simply navigates. The "Create one" link of the old empty state is gone
    (the inline creator replaces it).
    **Switching the kind keeps what was typed:** Transfer and Expense / Income render different amount inputs, so
    `changeKind` reads the current `amount`, `note` and `tags` from the form and uses them as the defaults of the newly
    mounted inputs. The date is React state and already stayed; the wallet carries over as the transfer's From and back,
    the category only when it fits the new kind; Received is not carried.
- **/categories** — month + currency switch at the top (default current month, `pickDefaultCurrency`). A "Spending
  split" card: the month's expense total and one segmented bar with a legend (one shade of the accent ramp per
  category, largest first). Then Expense and Income lists side by side: each row shows a swatch, the name, "N this
  month · M in all", a small share bar (expense only) and the month's amount in the chosen currency. A row expands
  in place (same pattern as transactions) to **Rename** (name input + button) and **Remove** — unused categories
  are removed after a confirmation; used ones need the "moving its N transactions to <select>" choice first, as now.
  Each list ends with a dashed "+ New expense/income category" input + Add. Errors and focus handling as before
  (inline next to the control; focus to the section heading after a removal; a `role="status"` announcement).
  Since the category gap work (2026-11-18) the open row also changes the kind (unused categories only), archives /
  unarchives, and removes a used category into a new one; archived categories are listed under "Archived" in their
  kind's card (see "Open row" and "Archived" below). Below the two cards: the **Tags** card (see "Tags" → Screens).
  - As built (step 7; `categories/page.tsx`, `components/categories/{category-section,category-row,spending-split}.tsx`,
    `lib/category-split.ts`):
    - **Month and currency**: `?month=` as on the Overview (invalid → the current month, a future month → the current
      one); `?currency=` through `resolveOverviewCurrency` (a held currency, archived wallets included, else
      `pickDefaultCurrency`); with only archived wallets (no default) their first currency by code; with no wallets at
      all there are no amounts, no share bars and no split card. The `MonthSwitcher` (`basePath="/categories"`) keeps
      `currency` only when it came from the URL; the `CurrencySwitch` links keep the month (`overviewHref(…,
      "/categories")`) and the switch is left out under the Overview's rule. Both sit in `PageHeader`'s actions and
      wrap under the title on phones.
    - **Converted view** (same rule and controls as the Overview: `?view=only`, `ConvertSwitch` in the header
      actions, `ConversionNotes` above the split card): in "All in <currency>" (default when a wallet in another
      currency exists) every row's `monthAmountMinor` is `getCategoryMonthAmounts(…, { convert })` — every
      currency converted at each day's rate — so the split card and the share bars cover all spending; currencies
      without a rate are left out with the note. The counts are never affected. The month switcher and the currency
      switch keep `view=only`.
    - **Spending split card** (`SpendingSplitCard`, server): the total is the sum of the expense categories'
      `monthAmountMinor` (every expense in that currency that month, archived wallets included — the same figure as
      `getMonthInsights().expenseMinor`), then "spent in <Month>". `spendingSplit(categories)` keeps the expense
      categories with an amount > 0, largest first (then name ignoring case, then id), ramp step `min(rank + 1, 5)`
      (`RAMP_BG`), an exact `fraction` for widths and whole `percent`s by largest remainder (they add up to exactly
      100; a non-zero share that rounds to 0 shows "<1%", `percentLabel`). The bar is a 14px `flex` row with 3px
      gaps, one `rounded-[5px]` segment per category with `flex-grow` = its amount and a 4px minimum width (at most 20:
      the smallest ones, which have one colour anyway, share the last segment, or a phone has no room for the shares),
      `aria-hidden` (`SplitBar`, `components/categories/split-bar.tsx`, shared with the /reports month view); the legend (`<ul>`, wrapping) carries the same data as text. Empty: "Nothing spent in August 2026
      in EUR."
    - **Lists**: one `<section>` card per kind — `<h2 tabIndex=-1>` "Expense · 5 categories" (active ones), a visible
      `role="status"` line under it — each its own `ExpandableList` (one open row per card, archived rows included).
      With only archived categories the empty line reads "No active expense categories. Add one below …". Row summary: a 10px
      swatch (expense: a small **square** in its ramp colour from the split via `rowShare`, as in the split's legend,
      so the colour follows the amount rank, not the row order; an expense with nothing this month: a hollow
      `--border-strong` square; income: a round `bg-income` dot), the category's own **colour** as a round dot
      (`GroupDot`, only when it has one) right before the **name**, and "N this month · M in all" (inline after a "·" from `sm`, a second line below it), the share bar (expense
      only, `w-12` / `sm:w-20`, `h-1.5`, `aria-hidden`, with ", N% of the month's spending" as visually hidden text
      after the amount) and the amount (income in `text-income`, unsigned; "—" muted, read as "nothing in EUR").
      An expense category with a budget adds the **budget meter** on a line of its own inside the row button (see
      "Budgets → Screens"); the expense card starts with the **Overall budget** row.
    - **Open row** (`CategoryPanel`, region "Edit Food"): "New name for “Food”" + the input (focused and
      selected on open, accent border), the **Colour** radios (`ColorChoice` from `src/components/ui/color-choice.tsx`,
      field `color`: "No colour" then the six palette dots, 44px targets, arrow keys move the choice; the same
      component as the wallet-group forms, which keep 32px swatches) + Save (primary) + Cancel; one form,
      `renameCategoryAction` (message "Renamed to “X”." when the name changed, else "Saved “X”."). Expense categories
      then get the budget form under a divider ("Budgets → Screens"). Under a divider:
      - **Kind**: unused → "Make it an income category" (secondary pill; a hidden `kind` field with the other kind,
        `changeCategoryKindAction`, no confirm); used → the muted line "Used by N transactions, so it stays an expense
        category: changing it would turn those entries into income." A refusal (it gained entries meanwhile, or the
        name is taken in the other kind) shows as an alert there.
      - **Archive**: "Archive" (secondary pill, no confirm — one click undoes it) with "Hides it from the entry form;
        its entries stay in reports and history."; archived → "Unarchive" with "Archived: hidden from the entry
        form. …" (`setCategoryArchivedAction(id, archived)`).
      With a budget, the kind change adds "Budgets are for expenses only, so its budget is removed with the change."
      and the removal says "Its budget is removed with it." (in the `confirm()` of an unused one, as a line above the
      button of a used one).
      Under another divider the remove flow: unused → "Remove Food" (ghost button in `--danger`, `confirm()`); used
      → "Remove, moving its N transactions to" + a select of the card's other **active** categories plus "A new
      expense category…" (`value="new"`), which shows "Name of the new expense category" (`moveToNewCategoryName`)
      + "Remove Food" (no confirm, as before); no other active category of its kind → only the name field, labelled
      "Remove, moving its N transactions to a new expense category named". For an active category a muted line adds
      "(It is your only active expense category.) To keep its entries where they are, archive it instead." The
      action reads `parseReplacement` (select "new" or no select → the name). A rename closes the row (focus back to
      its button; not when something was typed in the row since, `ExpandableRow` above) and announces in the section's
      status line; a removal and (un)archiving move the row out of its
      list, so they close it without restoring focus, focus the section heading and announce ("Archived “Food”.",
      "Removed “Food” and moved 3 transactions to the new category “Meals”."). A kind change moves the row to the
      other kind's card: the row closes, that card is told through a window event (`categories:moved`,
      `components/categories/category-move.ts`), announces "“Food” is now an income category." in its own status
      line, focuses its heading at once and the row's button as soon as the refreshed list has it. If an "unused" category gained transactions meanwhile, the refusal shows above the
      replacement form that now replaces the button (the action revalidates), and its field takes focus.
    - **Archived**: after the add row, when the kind has any, a muted `<h3>` "Archived · 2 categories" with "Hidden
      from the entry form; their entries stay in reports and history." and the archived rows (same summary, month
      figures and swatches as active ones; they still count in the split card).
    - **Add row**: a visually hidden label "New expense category", a dashed input with the placeholder "+ New expense
      category" and "Add" (secondary pill); errors and focus as before. The rows' old Rename / Remove buttons are
      gone; `category-row.tsx` holds the row summary and the open-row forms.
- **/account** ("Account settings") — not in `NAV_ITEMS`; reached from the account menu. `PageHeader` "Account
  settings", then four cards in one column (`max-w-xl`):
  1. **Profile** ("Signed in as <display name>."): user ID (with `USER_ID_HINT`), email (optional), first name /
     surname (optional, side by side from `sm`), **Time zone** (a native `Select` named `timeZone`: first "Not set
     (use this browser's)" with value `""`, then every zone of `groupedTimeZones()` in `<optgroup>`s by the part
     before the first `/` — "Africa", "America", …, "UTC" under "Other" last — labelled by the rest of the name with
     spaces for `_`; the account's zone preselected; the list is computed on the server and passed in as a prop so
     server HTML and hydration agree; hint "Sets your “today” (default dates, the current month; without one, the
     server’s date) and dates imported Spendee entries, whose times are in UTC."), current password (hint "Needed only when you change your user ID or
     email."), "Save profile". Prefilled from the account; after a result the inputs show the echoed / saved values.
  2. **Change password**: the form described in Auth → "Changing the password".
  3. **Devices** ("Sessions last 30 days unless you sign out."): the list of active sessions described in Auth →
     "Devices" (label, "This device" pill, "Signed in … · Last active …", a ghost "Sign out" on the others), then
     "You are signed in on this device only." or "You are also signed in on N other device(s) or browser(s).", and a
     secondary "Sign out other devices" button.
  4. **Delete account**: what gets deleted, a "Download a backup" link (`/api/export/backup`), "Type your user ID,
     **<id>**, to confirm", current password, and a danger "Delete account" button.
  Each form shows its success as a polite, non-alert notice (`role="status"`) above it and errors as the usual field
  errors / `FormError`; each current-password input has its own id (`profile-`, `pw-`, `delete-currentPassword`),
  all named `currentPassword`. The `@modal` slot has a null `account/page.tsx`.
- **/login** also shows "Forgot your password? Ask the administrator of this server to reset it." under the form,
  and with `?deleted=1` a status notice "Your account and all its data were deleted." above the heading.
- **Route contract between features**: `/transactions/new?wallet=<id>&kind=expense|income|transfer`, `/transactions/new?from=<id>`,
  `/transactions/<id>/edit`, `/transactions/transfers/<transferId>/edit`,
  `/transactions?wallet=<id>&month=YYYY-MM`, `/wallets/<id>?month=YYYY-MM`, `/wallets/new`, `/wallets/<id>/edit`,
  `/?month=YYYY-MM&currency=XXX`, `/categories?month=…&currency=…`. The transaction form pages accept
  `?returnTo=<path>` for their full-page form (only same-site relative paths starting with a single `/`, also once `.` and
  `..` are resolved, so not `/..//host`; default `/transactions`); the dialog ignores it and closes instead.

## Budgets

A monthly spending limit per expense category, plus an optional overall one (all spending). Table `budgets` (see
"Data model"); service `src/server/budgets.ts`; pure display helpers `src/lib/budgets.ts`.

### Rules

- **One amount for every month**, in one currency; no history. A past month is compared with the current amount.
- **Expense categories only**, one budget per category and one overall per user (the partial unique indexes).
  Archived categories may have one.
- The **currency** is one the user holds a wallet in (archived wallets count); the typed amount goes through
  `parseAmount(value, currency)` in the action, the service takes minor units.
- **Progress is measured in the budget's own currency over every wallet** (archived included, every wallet group):
  the month's expenses in the category (overall: all expenses), summed per category, date and currency, each sum
  converted once at that date's rate (`tableFor(convert, date)`, the same mechanism as the "All in <currency>"
  views). A currency without a rate is left out and named (`missingCurrencies`). It never depends on the page's
  currency switch or "All in / only" switch. Transfers and income never count.
- **Account-wide.** In a group scope progress is not shown; one line says "Budgets cover all your wallet groups, so
  their progress shows only with All groups selected." (both on /categories and in the Overview card). The budget
  form still works there.
- **A category's life:** removing it removes its budget (FK `on delete cascade`); archiving keeps the budget and its
  progress (archiving is undone with one click, so nothing is thrown away); switching an expense category to income
  removes its budget in the same DB transaction (`changeCategoryKind` → `budgetRemoved`). A refused kind change keeps it.
- In the backup (JSON) only, not in the CSV ("Import / export").

### Services

```ts
// src/server/budgets.ts
type BudgetView = { id; categoryId: number | null /* null = overall */; currency; amountMinor }
type BudgetProgress = BudgetView & {
  category: { name; archived: boolean; color: GroupColor | null } | null /* null = overall */;
  spentMinor; remainingMinor /* amount − spent, negative when over */; missingCurrencies: string[] }
type MonthBudgets = { month; budgets: BudgetProgress[] /* overall first, then the category order */;
  elapsed: { day; days } | null /* the current month only: day N (monthDayN) of the month's length */ }
listBudgets(userId): BudgetView[]                                              // overall first, then by category id
setBudget(userId, { categoryId: number | null; currency; amountMinor }): BudgetView   // create or replace in place.
//   VALIDATION: currency not a code (field currency) or not held ("Choose the currency of one of your wallets (EUR, JPY).",
//   or "Add a wallet first…" without wallets; field currency); amountMinor not a positive safe integer ≤ MAX_AMOUNT_MINOR (field amount);
//   an income category (field categoryId). NOT_FOUND (field categoryId): missing or another user's category.
//   Reads the category FOR SHARE (a concurrent kind change waits); a unique violation from a simultaneous first
//   write retries as a replace.
removeBudget(userId, categoryId: number | null): boolean                       // false when there was none (or not the user's)
getMonthBudgets(userId, { month; today; convert?: Conversion }): MonthBudgets  // VALIDATION (field month / today).
//   Without `convert` only spending already in a budget's currency counts; every other currency is missing.
// src/lib/budgets.ts (pure)
budgetShare / budgetPercent (floored) / isOver / budgetBar(b, elapsed): { fill /* capped at 1 */; pace: number | null }
spentOfLine ("€120.00 of €300.00"), leftLine ("€180.00 left" | "Limit reached" | "€20.00 over"),
paceLine ("40% spent · day 10 of 30"; a past month "40% spent"), missingLine ("RON not counted: no exchange rate")
closestToLimit(budgets, limit = 3)                                             // category budgets only, largest share first
```

The pages call `getMonthBudgets` only without a group scope and when the account has budgets; `convert` is the page's
own conversion when it has one, else `getConversion(user.id, monthStart, monthEnd)` when the currencies held (archived
wallets included) and the budgets' own currencies are more than one in all (`budgetsNeedConversion(held, budgets)`,
`src/lib/budgets.ts`: a budget in a currency no wallet holds any more still counts the other currencies' spending).

Actions (`src/app/(app)/categories/actions.ts`, bound target = category id or `null` for overall):
`setBudgetAction(target, prev, formData)` (fields `amount`, `currency`; "Enter an amount.", the currency-precision
messages of the entry form, "Enter an amount greater than zero."; success "Budget for “Food”: €300.00 a month." /
"Overall budget: €2,000.00 a month."), `removeBudgetAction(target)` ("Removed the budget for “Food”." / "Removed the
overall budget."). Both `revalidatePath("/", "layout")` and echo `values` on errors. `changeCategoryKindAction`
appends "Its budget was removed." when it was.

### Screens

- **Budget meter** (`BudgetMeter`, `src/components/categories/budget-meter.tsx`, phrasing content so it fits inside a
  row button): "€120.00 of €300.00" and, right-aligned, "€180.00 left" (muted) or "€20.00 over" (`text-danger`); an
  8px bar (`aria-hidden`; the text carries the same figures): the fill is the share spent, capped at the end,
  `bg-muted-foreground`, `bg-danger` once over; for the current month a 2px `bg-foreground` tick (ringed in
  `--surface`) at day N ÷ days, so "60% spent at day 10 of 30" reads at a glance; under it "40% spent · day 10 of
  30" and, when some spending is left out, "RON not counted: no exchange rate".
- **/categories**, expense card: the first row is **Overall budget** · all spending, with "€2,000.00 a month" or
  "Not set" on the right and the meter under it; its panel is the budget form + Cancel. Every expense row with a
  budget shows "Budget:" (visually hidden) + the meter on a line of its own (the row button wraps, `flex-wrap`,
  indented to the name). The open row's **budget form** (`BudgetForm`, after the rename / colour form): label "Monthly
  budget for “Food”" (overall: "… for all spending"), the amount (`inputMode="decimal"`; what is typed stays after an
  answer), the currency (a `Select` keyed on its value when there are several held currencies, "Budget currency" for
  screen readers; one currency: a hidden field and the code as text; it stays the one the form was opened with when a
  refresh brings a page in another currency), "Set budget" / "Save budget"; a note "Now
  €300.00 a month. The same amount every month, over all your wallets and groups; spending in other currencies is
  converted at each day's rate."; with a budget, "Remove the budget for Food" (ghost, danger, no confirm). Without
  wallets: "Add a wallet to set a budget: …". Success closes the row (unless something was typed in it since) and
  announces in the card's status line.
- **Overview** `BudgetsCard` (`src/components/dashboard/budgets-card.tsx`), between the insight cards and Wallets /
  Latest when the account has a budget: heading "Budgets", a link to `/categories` (with the month in view)
  "Manage budgets" or "All budgets (N more)", then a grid (1 / 2 / 4 columns) of the overall budget ("All
  spending") and the three category budgets closest to or over their limit (`closestToLimit`), each name (with its
  colour dot, "(archived)" when archived) over its meter. In a group scope only the one line.

## Import / export


Purpose: data portability for a self-hosted app — back up an account, move it to another instance, and get
transactions in and out of a spreadsheet. Importing bank statements in arbitrary formats (column mapping,
per-bank presets) is **out of scope** for the app; the separate Statement Importer artifact
(`docs/STATEMENT-IMPORTER.md`) turns statements into this CSV.

### Formats

- **Backup (JSON)** — the whole account, lossless: `{ app: "expenses-tracker", version: 1, exportedAt, wallets[],
  categories[], transactions[], transfers[] }`. Wallets carry name, currency, initial balance and archived flag;
  an optional `group` (the wallet group's name; absent in files written before wallet groups, and the version stays
  1) and an optional `archivedAt` (ISO timestamp of when an archived wallet was archived; restored on import, absent
  in older files, which then archive as of the import; the instant, in UTC, must fall between `FIRST_DATE` and
  `LAST_DATE` of `src/lib/dates.ts`, 1900-01-01 to 2999-12-31, else it is a problem on that field); an optional top-level `groups[]` (name, colour, archived flag, in display order; absent in older files — see
  "Wallet groups"); categories name + kind and an optional `archived` flag (written since 2026-11-18, always as `true` / `false`;
  absent in older files, which import as active; the version stays 1) and an optional `archivedAt` (as for wallets:
  written for an archived category, restored on import; absent → archived as of the import); transactions date, kind (`expense`|`income`), wallet ref, category ref, amount, note;
  transfers date, note, from/to wallet refs, amount sent, amount received; an optional top-level `manualRates[]`
  (the user's own exchange rates from `/rates`: `{ currency, base, effectiveDate, rate }`, `rate` the exact decimal
  string stored, by currency then date; absent in older files); an optional `color` per category (a `GROUP_COLORS`
  key, written only when set; anything else reads as none); an optional top-level `budgets[]` (`{ category?, currency,
  amountMinor, amount }`: `category` names an expense category of the file, absent or null for the overall budget;
  the overall one first; absent in older files); an optional top-level `recurring[]` (the repeating
  entries: `{ id, walletId, kind, category, amountMinor, amount, note, frequency, interval, startDate, endDate,
  nextDate, paused }` — the wallet by the file's wallet id, the category by `kind` + name, `nextDate` null = ended; in
  creation order; absent in older files) and, per transaction, an optional `recurringId` (the `recurring[].id` that
  made it); per transaction an optional `tags` (its tag names, sorted; absent when it has none) and an optional
  top-level `tags[]` (`{ name }`, every tag of the account by name, unused ones included; absent in older files; see
  "Tags"). The version stays 1. References use ids local to the file.
  Amounts are written both as integer minor units and as a decimal string; minor units are authoritative on
  import. **Never** contains the user's email, password hash, sessions or database ids of other users.
- **Transactions (CSV)** — one row per expense / income / transfer, columns
  `date,type,wallet,currency,amount,category,note,to_wallet,to_currency,to_amount,group,archived,kind,tags`.
  `tags` (optional, added with tags, always the last column) holds an expense's or income's tag names separated by
  ", " (sorted; see "Tags" → Import and export); it is empty on transfer, wallet and category rows.
  `type` is `expense` | `income` | `transfer` | `wallet` | `category`; `amount` is positive, plain decimal with a dot, no thousands
  separator, in the wallet's currency; a transfer is **one** row (`wallet` → `to_wallet`, `to_amount` = amount
  received). `group` (optional) names the group of the row's `wallet`.
  **Wallet rows** (`type` = `wallet`, written first by the export) describe a wallet: `wallet`, `currency`, `amount` =
  its initial balance (may be negative; empty = 0), `group`, `archived` = the date it was archived (`YYYY-MM-DD` or
  `DD.MM.YYYY`, empty = active); `date` is ignored and `category`, `note`, `to_*` must be empty. `group` and
  `archived` are optional columns, so files from before they existed import unchanged (an older app rejects a file
  with wallet rows: "not a type").
  **Category rows** (`type` = `category`, written after the wallet rows, before the entries) describe a category:
  `category` = its name, `kind` = `expense` | `income` (required on these rows; the `kind` column is optional and
  must be empty on every other row), `archived` = the date it was archived (`YYYY-MM-DD` or `DD.MM.YYYY`, empty =
  active); `date` is ignored and `wallet`, `currency`, `amount`, `note`, `to_*`, `group` must be empty. The export
  writes one for each **archived** category the exported rows use (in creation order); active categories need none.
  An import uses a category row only when it creates that category (created archived on that date at 00:00 UTC, or
  active; an unused described category is created too); an existing category's row is ignored, and a second row for
  the same kind + name is a problem ("already described on line N"; across files, one that differs is a problem at
  the later file). RFC 4180 quoting, UTF-8 with BOM (so Excel opens it correctly), CRLF line endings, ISO dates.
  Text cells that start with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'` on export (spreadsheet formula
  injection) and that prefix is removed again on import, so export → import round-trips exactly.

### Export

- `GET /api/export/backup` → `expenses-tracker-backup-YYYY-MM-DD.json`; `GET /api/export/transactions` → `…-transactions-YYYY-MM-DD.csv`.
  Both require a session (401 otherwise — route handlers are not covered by the `(app)` layout), are scoped to
  the signed-in user, and answer with `Content-Disposition: attachment` and `Cache-Control: no-store`.
- The CSV export accepts the same filter query parameters as `/transactions` (wallet, kind, category and tag — one
  id or several, comma-separated —, min, max, from, to, q; an invalid amount bound answers 400 with the reason as
  `{ error }`, and the list's link leaves such a bound out) and `group` (a wallet group id, `parseIdText`, dropped when invalid; ignored when `wallet` is given) and exports **all** matching rows (no pagination). It
  starts with one wallet row per name + currency for every wallet the exported rows use and, when no filter other than
  `wallet` / `group` is given, for every wallet in that scope (unused ones too). Same-named wallets of one currency
  share one wallet row (a CSV merges them): initial balances summed, archived only when all are (latest date), the
  group of the wallet an import would send rows to (oldest active, else oldest); every row's `group` cell uses that
  group too. All of them in the `wallet` / `group` scope count, also those none of the exported rows use, and none outside
  it (of a name that only a transfer out of the scope brings in, all), so exports of single months describe the wallet
  alike. `/transactions` gets an "Export CSV" action that carries
  its current filters. Since step 4 it also takes `month=YYYY-MM`; unlike the list, a missing `month` (or
  `month=all`) means all time, so the list's link always writes out the month it shows (`exportCsvHref`) and a bare
  `/api/export/transactions` still exports everything.
- `GET /api/export/context` → `expenses-tracker-context-YYYY-MM-DD.json`: the account's **wallets and
  categories only** — `{ app: "expenses-tracker", kind: "context", version: 1, exportedAt, wallets: [{ name,
  currency, archived, group }], categories: [{ name, kind, archived }] }` (`group`, the wallet group's name, and the
  categories' `archived` flag were added later and are optional in the schema; the version stays 1; archived
  wallets and categories are included and flagged, a wallet also when only its group is archived, and the Statement
  Importer leaves them out, as an import can add nothing to them) — small and free of transactions, so it can be handed
  to companion tools (the Statement Importer artifact) that need to know the user's wallets and categories
  without receiving their history. Same auth and headers as the other exports. The `/data` page offers it as a
  third download, "Wallets & categories (JSON)", with one sentence saying what it is for, next to a "Copy to clipboard"
  button that puts the same JSON on the clipboard for pasting into the artifact (with a selectable fallback
  when the clipboard is refused). As built: wallets and categories are listed in creation order (as in the backup);
  Copy starts the clipboard write inside the click (a `ClipboardItem` whose text is the pending fetch, which Safari
  needs) and falls back to `writeText`; when the browser refuses, the JSON appears selected in a read-only text box
  under the buttons. A successful copy shows "Copied" for 2.5 s; when the file cannot be fetched, "The wallets and
  categories couldn't be loaded. Try again." (an ended session says that).

### Import

- Accepts a backup JSON or a transactions CSV (detected from content, not the file name), or several files at once
  (see "Importing several files at once"), or a .zip of such files (see below). Limits: 5 MB and 50 000 rows (for the
  whole selection, unpacked); a selection that is exactly one backup (plain or the only file in a zip) may be up to
  64 MB instead (`IMPORT_MAX_BACKUP_BYTES`, unpacked size), because a backup cannot be split and the app must read
  back any backup it writes (about 207 bytes per plain entry pretty-printed, so 50 000 entries are about 10 MB). The
  larger limit applies only once the selection is known to be one backup: the file starts like every backup the app
  writes (`{` then `"app": "expenses-tracker"`, `looksLikeBackup` in `src/lib/backup-format.ts`, which reads only the
  first 256 characters), so a large CSV is still refused by its size before it is parsed. A backup over its limit
  gets "The backup is 70.2 MB; a backup can be at most 64 MB." (no advice to split it). Raise the Server Action /
  request body limit accordingly and reject anything larger with a clear message.
- **Encoding** (`expandUploads`): UTF-16 when the file starts with its byte order mark (Excel's "Unicode Text"), else
  UTF-8, strictly. A file with other bytes (Excel's plain "CSV" on Windows writes accented letters in the system's old
  code page) is refused before anything is parsed, with one message that names every such file of the selection and says
  to save it as "CSV UTF-8". Which code page it is cannot be told from the bytes, and read as UTF-8 its letters would be
  stored as replacement characters.
- CSV reading is tolerant of what spreadsheets do to files: optional BOM, `,` / `;` / tab delimiter (auto-detected
  from the header line, the first one that is not blank), CRLF or LF, quoted cells with embedded newlines, header names case-insensitive and in
  any order, unknown columns ignored, blank rows (nothing but empty cells or spaces, above the header too) skipped, cells
  missing at the end of a row read as empty. A row with **more** cells than the header is a problem at that line, and the
  only one reported for it: a separator in a cell without quotes (`12,50` in a comma-separated file) has moved its other
  cells over. A blank extra cell counts too, since that is how such a row ends when its last column is empty. Where the
  header has a column to spare the row is no longer than it, so in a comma-separated file a whole amount (`amount`, or a
  transfer's `to_amount`) followed by one to three digits in the next column, when that is one of ours (but not a transfer's
  other amount), is the row's only problem too (`12` + `50`, `1 234` + `50 €`, `1` + `234.50`): it asks for quotes or for the decimals of a whole amount
  (`12.00`, as the export writes it). Decimals may follow three digits only, and after them the currency's code, the sign
  the app writes for it (`lei`, `kr`) or a sign such as €; a cell that stands in quotes is never the rest of an amount. In
  a currency without decimals only three digits count, and only in a row shorter than the header (the export's rows are
  not). Spaces around the quotes are ignored when these hold the whole cell (`"Food" , "a, b"`); else
  (`, "Lunch" with Bob`) they are text. Other broken quoting (a quote never closed, text after a closing quote) is a problem at that line; the reader then drops that record and resyncs on the next physical line, so the
  rows after it are still checked and every problem shows in one preview (a broken header stops there). Amounts go through `parseAmount` with the wallet's
  currency (so `12,50` works and too many decimals is an error). Dates: `YYYY-MM-DD` or `DD.MM.YYYY`; anything
  else (e.g. slashes, which are ambiguous) is an error that says which formats are accepted.
- **Import always adds to the current account; it never deletes or overwrites.**
  - Wallets are matched by name + currency (ignoring case); a missing wallet is created (CSV: its wallet row's initial
    balance and archived date, else 0 and active; backup: the file's initial balance, archived flag and `archivedAt`).
    An existing wallet's name, initial balance, archived state and group are left untouched (its wallet row and
    `group` cells are ignored). The same name with a different currency is a different wallet.
  - A wallet that an import creates goes into the target group (see "Wallet groups"); a backup's `group`, or the CSV
    `group` of its rows, names its group instead (matched ignoring case, created when missing). In a CSV a wallet has
    one group: a second, different `group` for the same wallet is a problem at that line; so is a second wallet row
    for it. Across the files of one selection, wallet rows / groups are merged; two files that disagree are a problem
    at the later one.
  - Categories are matched by kind + name (ignoring case); missing ones are created (from a backup with its
    archived flag and `archivedAt`, from a CSV with its category row's archived date; the preview's
    `categoriesToCreate` entry then carries `archived: true` and the preview card says "(archived)" after its name).
    An existing category's archived state is left untouched. A backup category's `color` is set only on a category
    the import creates (an existing one keeps its own); two file categories merged into one keep the first colour.
  - **Budgets** (backup `budgets`): each one the account lacks (the overall one, or a category — existing or
    created by the import — without a budget) is added; one the account already has is kept as it is, with a notice
    `budgets-kept` when the file's currency or amount differs (as the manual rates). Problems: an unknown currency
    code, a `category` that names no expense category of the file (an income one is named as such), a second budget
    for the same category (ignoring case) or a second overall one, a decimal `amount` that disagrees with
    `amountMinor`. The currency need not be held. The preview counts them (`budgetsToAdd`, "Budgets: N to add to the
    Categories page."; also in the confirmation differences and the success line).
  - **Manual exchange rates** (backup `manualRates`): each one the account lacks (by currency + effective date) is
    added; one the account already has for that currency and date is kept as it is (import adds, never changes),
    with a notice `manual-rates-kept` when the file's rate or base differs. Validated like `setManualRate` (ISO
    currencies, not EUR as the currency, a base other than the currency, a valid date, a positive decimal rate; two
    for the same currency and date in one file is a problem), except that the currencies need not be held: a wallet
    may have been deleted since. The preview counts them (`manualRatesToAdd`, "Your own exchange rates: N to add to
    the Rates page."; also in the confirmation differences and the success line).
  - **Repeating entries** (backup `recurring`): validated like `createRecurringEntry` (a wallet id of the file, a
    category name, interval 1–99, valid dates, end and next date not before the start; a next date after the end
    reads as ended), problems on `recurring[i].<field>`; a category only a rule names is created like any other. A
    rule the account already has — same wallet, category, kind, amount, note, frequency, interval, start and end date
    — is skipped (next date and paused state are not compared); any other is created as the file has it (next date,
    paused as of the import), before the entries. A transaction's `recurringId` must name a rule of the file (a
    problem otherwise) and links the added entry to the created or matched rule; duplicate entries are skipped as
    usual and keep their own link. Entries due after the file's next date are made by the next request (the hook).
    Preview: `recurringToAdd`, `duplicateRecurring` ("Repeating entries: N to add, M you already have"; also in the
    confirmation differences and the success line). Not in the CSV.
  - **Duplicates are skipped by default** (checkbox "Skip transactions that already exist", on): entries are
    compared on (wallet, kind, category, date, amount, note) — transfers on (from, to, date, both amounts, note) —
    as a multiset: if the file has 3 identical entries and the account already has 1, 2 are added. Importing the
    same file twice therefore adds nothing the second time, while genuinely repeated purchases inside one file
    are kept.
- **Two steps: preview, then confirm.** The preview parses and validates the whole file and shows: transactions
  and transfers to add, duplicates skipped, wallets and categories that will be created, and every problem with
  its line number (CSV) or path (JSON) — show the first 50 and the total. If there is any problem, nothing can be
  imported: the user fixes the file and tries again. Confirm re-runs the same validation server-side (the preview
  result is never trusted) and writes everything in **one DB transaction** — all or nothing. When the account
  changed in between, the confirmation says so explicitly: the panel compares the confirmed counts with the preview
  it showed (transactions, transfers, duplicates, new wallets / groups / categories) and lists each number that
  differs ("11 transactions (preview: 12)"), or that problems appeared that the preview did not have.
- The file is untrusted input: validate with zod, cap sizes and string lengths with the same rules as the
  services (names, notes, amounts > 0 and ≤ MAX_AMOUNT_MINOR, |initial balance| ≤ MAX_AMOUNT_MINOR, valid ISO currencies, kind/category match, from ≠ to,
  cross-currency transfers need a received amount), ignore unknown fields, reject unknown `version`s.
- Everything is created under the signed-in user; nothing in the file can reference or affect another user.

### Provider formats

Besides its own two formats, the importer recognises exports from other apps. Each provider is a small parser
that turns the file into the importer's internal parsed form; planning, preview, duplicate skipping and the
all-or-nothing write are shared and unchanged. The app's own CSV rules are **not** loosened to accommodate a
provider. Adding a provider later should mean adding one module and registering it, not touching the planner.
There is no export in provider formats.

**Spendee (CSV export)**

- Detected from the header row (not the file name): it has `Date`, `Wallet`, `Type`, `Category name`, `Amount`,
  `Currency`, `Notes` (names case-insensitive, any order) — i.e. a `Category name` column and no `category`
  column. Spendee writes `;`-separated, fully quoted, UTF-8, CRLF; the existing CSV reader already copes with
  that, including notes with embedded newlines. `First name`, `Last name` and any other column are ignored.
- `Date` is `YYYY-MM-DD HH:MM:SS`; the date part is taken as written (no time-zone conversion) and the time is
  dropped. A bare `YYYY-MM-DD` is accepted too.
- `Type` is `expense` or `income` (case-insensitive). Any other value is a problem for that line ("not
  supported") — transfers are not guessed at, because their Spendee representation is unknown.
- `Amount` is a signed decimal with a dot: negative for expenses, positive for income. The stored amount is the
  absolute value and the type decides the direction. A sign that contradicts the type, or a zero amount, is a
  problem for that line.
- Spendee can export more decimals than the currency has (converted foreign purchases, e.g. `-24.5806912` RON).
  Those amounts are **rounded half away from zero to the currency's decimals**, using decimal-string arithmetic,
  never floats. An amount that rounds to zero is a problem. The preview carries a notice with how many amounts
  were rounded.
- `Wallet` + `Currency` identify the wallet exactly as in the native CSV (matched by name + currency, created with
  an initial balance of 0 when missing; the archived-wallet rule applies). `Category name` + type identify the
  category (matched ignoring case, created when missing). An empty wallet, currency or category name is a problem.
- `Notes` becomes the note, with the usual limits.
- The preview names the format ("Spendee export") and, like the native CSV, says that new wallets start at 0.
- Rules settled while building:
  - Detection: a header with a `Category name` column and **no** `category` column is Spendee; then `Date`, `Wallet`,
    `Type`, `Category name`, `Amount`, `Currency` are required (a missing one is a line-1 problem naming it) and
    `Notes` is optional. A native CSV that happens to have an extra `Category name` column stays native.
  - Date: `YYYY-MM-DD`, optionally followed by ` HH:MM` or ` HH:MM:SS` (or `T` instead of the space); an impossible
    date or time is a problem. Other formats (e.g. `29.04.2019`) are problems — Spendee doesn't write them.
  - Amount: `[+|-]digits[.digits]` only (no decimal comma, grouping or exponent). `-0` / `0` is "must not be zero";
    an amount that only becomes zero by rounding says what it rounds to. Magnitudes above `MAX_AMOUNT_MINOR`
    (10^13 minor units) are rejected ("the largest amount is …"). A rounded amount is one where a **non-zero** digit was dropped (`-30.500` is not
    counted). One notice per currency, counting rows that are otherwise valid:
    `{ code: "amounts-rounded", count, message: "31 amounts had more decimals than RON allows and were rounded to 2 decimals." }`
    (0-decimal currencies: "…rounded to whole units.").
  - Text cells are taken literally (no `'` formula-prefix removal: Spendee doesn't write one). Problem messages are
    prefixed with Spendee's column names (`Amount: …`).

**Spendee — per-wallet export with transfers (the current Spendee export)**

Spendee now exports **one file per wallet**, with a different dialect from the older single-file export. Both
dialects are the same provider format ("Spendee export") and are detected the same way.

```
Date,Wallet,Type,Category name,Amount,Currency,Note,Labels,Author
2026-08-08T11:06:15+00:00,Joint,Expense,Groceries,-83.93000000,EUR,,,"Jane Doe"
2026-08-17T08:41:32+00:00,Savings,Outgoing Transfer,,-300.00000000,EUR,rent share,,"Jane Doe"     ← in the Savings file
2026-08-17T08:41:34+00:00,Joint,Incoming Transfer,,300.00000000,EUR,rent share,,"Jane Doe"        ← in the Joint file
```

- `,`-separated, LF, cells quoted only when needed, UTF-8. The note column is `Note` (older dialect: `Notes`);
  accept either. `Labels` and `Author` are new; `Author` is ignored.
- `Type` is `Expense`, `Income`, `Outgoing Transfer` or `Incoming Transfer` (compare case-insensitively).
- `Date` is an ISO timestamp **with a UTC offset**. A timestamp with an offset is converted to a time zone and
  that local calendar date is used (an entry made at 00:30 local time must not land on the previous day, or the
  previous month). The zone is, in order: **the account's time zone** (Auth → "Time zone") when set; else the
  importing browser's IANA zone, sent with the upload; else (missing or invalid) UTC. Because the account's zone wins,
  re-importing the same files from a browser in another zone dates every entry the same way and finds them all as
  duplicates. A timestamp without an offset (the older dialect) is still taken as written. The preview carries a
  notice naming the time zone used and where it came from. *(2026-11-18: taking the date as written in the file —
  UTC — was tried and reverted: it moved entries made just after local midnight to the previous day.)*
- `Amount` has 8 decimals; trailing zeros are not "rounding". Genuinely over-precise amounts (currency
  conversions) are rounded as before, with the notice.
- `Labels`: kept by appending them to the note (`note · labels`, or just the labels when there is no note), with a
  notice counting the affected entries. **They do not become tags** (since tags exist, 2026-11-25, deliberately): the
  note is part of an entry's duplicate identity, so moving labels out of it would make files imported before import
  again.
- **Transfers** are written as two rows in two different wallets' files: an `Outgoing Transfer` (negative) in the
  source wallet and an `Incoming Transfer` (positive) in the destination, with an empty category, the same note,
  and timestamps at most a couple of seconds apart. The importer pairs them into one transfer:
  - candidates for an outgoing row are incoming rows in a **different wallet**, with the **same note**, within
    **10 seconds**, and — when both wallets have the same currency — the **same amount**; different currencies may
    have different amounts (sent vs. received);
  - pairs are assigned closest-in-time first, each row used once; a tie that cannot be resolved by time is a
    problem naming both lines, never a guess;
  - the transfer takes the outgoing row's date and note; the two rows count as **one** transfer in the preview and
    for duplicate skipping;
  - a transfer row left **without a partner** is a blocking problem that says which file and line, and that the
    other wallet's export must be included in the same import. Because that would be a dead end when the other
    wallet no longer exists, the import has an option — off by default, offered where that problem is shown — to
    import unpaired transfer rows as plain income / expense entries in a category named `Transfer` instead.
  - a category on a transfer row is ignored.

### Importing several files at once

- The file picker accepts multiple files, and the whole selection is **one import**: one preview, one
  confirmation, one all-or-nothing DB transaction. This is what makes Spendee's per-wallet files usable, since a
  transfer's two rows live in different files.
- A selection may mix native CSVs and provider CSVs. A **backup must be imported on its own** (its wallets are
  identified by position, which cannot be merged with other files); combining it with other files is a problem.
- Limits apply to the selection as a whole: 5 MB in total (64 MB when the selection is one backup, see "Import"),
  50 000 rows in total, at most 50 files.
- **Zip uploads** (added 2026-11-18): a selected file whose content starts with a zip header (`PK\x03\x04`, or
  `PK\x05\x06` for an empty zip; recognised by content, not name) is unpacked in the action
  (`expandUploads` in `src/server/import-upload.ts`, with `fflate`) into its `.csv` / `.tsv` / `.txt` / `.json`
  files, named `archive.zip › path/in/zip.csv` and sorted by path; folders, `__MACOSX/`, dot files, other types and
  nested zips are skipped. The zip itself counts towards the 5 MB upload limit, and its unpacked files count towards
  the same 5 MB (checked against the sizes the zip declares before inflating, so a zip bomb is refused cheaply, then on
  the inflated data, then by the service on the text) and towards the 50 files. A zip that is the whole selection and
  holds exactly one importable file, named `.json`, whose first 256 bytes start like a backup gets the backup limit
  (64 MB unpacked) in these checks; only those first bytes are inflated to tell (`zipEntryHead`: fflate's streaming
  `Unzip` fed 1 KiB at a time and stopped once it has them), so a `.json` that is not a backup keeps 5 MB and is
  refused from its declared size before it is inflated. When the head cannot be read that way the file is inflated
  and its first 256 bytes decide before it is decoded. The service then checks the text again and applies 5 MB to
  anything that is not a backup. Errors: "The files in
  “x.zip” are larger than 5 MB in total once unpacked…", "The backup in “x.zip” is 70.2 MB once unpacked; a backup can
  be at most 64 MB.", "“x.zip” could not be read as a zip file (…)", "“x.zip” contains no CSV or JSON files to
  import.", "51 files were selected (counting the files inside zips)…". Zips and plain files can be mixed; the
  unpacked files are one import like any selection.
- Problems and notices name the file they came from (file name + line) whenever more than one file is selected.
- The same file selected twice (identical content) is used once, with a notice — otherwise its entries would
  count double inside the multiset duplicate rule.
- Duplicate skipping, wallet/category matching and creation work across the whole selection exactly as for one
  file. The preview lists the files with the format detected for each. Duplicates are found against the account only,
  as for one file: an entry that is in two different files of one selection is two entries (like a repeated
  purchase inside one file) and is added twice; overlapping files are harmless only when imported one after the other.
- Rules settled while building (Spendee per-wallet dialect and multi-file):
  - Both Spendee dialects accept all four types; `Note` is used when present, else `Notes`; problem messages use the
    column name as written (`Note: …`). A note that exceeds 500 characters only once the labels are added is a
    problem ("… (with the labels added)"). Labels are trimmed with inner whitespace collapsed and kept as written.
  - Timestamps: `YYYY-MM-DD`, then optionally `[ T]HH:MM[:SS[.fraction]]`, then optionally `Z` or `±HH[:]MM`. With
    an offset the date is the instant's date in the import's zone (`dateInTimeZone`) and `shifted` = that differs
    from the written date (counted for the notice); without one, the written date. The zone: `getUserTimeZone(userId)`
    (read by `previewImport` / `runImport`), else the browser's validated with `Intl` (`resolveTimeZone`: canonical
    name, ≤ 100 chars; missing → UTC; invalid → UTC and the notice says the browser's zone was not recognised).
  - Pairing: the "same note" is the `Note` cell (trimmed) **without labels**; the transfer's note is the outgoing
    row's note + its labels, or + the incoming row's labels when the outgoing row has none. Offset-less times are
    read as written for pairing; a bare date counts as 00:00. The window is inclusive (10 s pairs, 11 s does not).
    Candidates are processed by distance; at one distance, rows competing for each other form a group: a group of
    one outgoing and one incoming row pairs; a group whose outgoing rows are all identical and whose incoming rows
    are all identical (wallet, amount, instant, date, note) pairs them one-to-one in file order; any other group is
    **one** blocking problem listing every row (file, line, amount, wallet) and those rows are not reported again as
    unpaired (the unpaired option does not apply to them).
  - A transfer row with its own problem (bad amount, sign, date, wallet, note…) is kept aside as a *broken* row
    (`brokenTransferRows`: direction, wallet key, currency, amount, instant, note — whatever it got right). A row left
    unpaired that could have paired with a broken row (opposite direction, another wallet, same note, within 10 s,
    same amount when the currency is the same; unknown fields match anything) is **not** reported or counted as
    unpaired: one mistake, one problem. Each broken row covers at most one leftover, the closest in time.
  - Unpaired rows (option off): one problem per row, at its file + line, e.g. "Outgoing transfer of 40.00 EUR from
    “Savings” on 2026-08-01 has no matching Incoming Transfer row in another wallet (same note, at most 10 seconds
    apart). Select the other wallet's Spendee export too … or … turn on “Import unpaired transfers as income /
    expense”." Option on: outgoing → expense, incoming → income, category `Transfer` of that kind (matched / created
    like any category), the row's note; notice `unpaired-transfers`. `ImportPreview.unpairedTransfers` counts such
    rows either way, so the UI can offer the option.
  - Spendee notices are selection-wide (no `file`), in this order: `time-zone` (count = rows with an offset;
    "Spendee records the time of each entry; dates are taken in <zone>. 5 entries fall on a different day than the
    UTC date in the file." / "… No entry changes day because of that.", where <zone> is "your account's time zone,
    Europe/Bucharest", "this browser's time zone, Europe/Brussels (set one in Account settings so every browser dates
    them alike)", "UTC (this browser's time zone was not recognised; set one in Account settings)" or "UTC (set a
    time zone in Account settings)"), `labels` (rows with labels), `amounts-rounded` (per currency,
    as before), `unpaired-transfers`. A file selected twice adds `duplicate-file` first, with `file` set.
  - Selection checks, in order: no files → "No file was received."; more than 50 files; total UTF-8 size over 5 MB
    ("The selected files are larger than 5 MB in total. Import them in smaller groups."; one file: "The file is
    larger than 5 MB. Split it into smaller files and import them one by one."), unless the selection is one file
    that `looksLikeBackup`, which may be up to 64 MB ("The backup is 70.2 MB; a backup can be at most 64 MB.");
    identical texts are
    used once; a backup with any other (distinct) file → one problem naming the backup(s), nothing parsed; each
    file is parsed by its own detected format (an empty file is a problem for that file); total rows over 50 000;
    then each format's `finalize`. Problems are ordered by file, then line; whole-file problems first.
  - One file (string or one-element list) behaves exactly as before: no `file` on problems or notices. With
    several files, wallets are merged by name + currency and categories by kind + name (first spelling wins),
    `walletMatching` is `merge`, and `format` is the common format or `null` when they differ (`formatLabel` then
    joins the distinct labels with " + ").

### Screen

- **/data** ("Import & export") — (new wallets go into the selected wallet group; from two groups the panel says which
  and the preview names the group of each new wallet and lists groups to create) an Export card (each row: format tile, title and description, with its button(s) on their own line underneath; backup JSON, transactions CSV, wallets & categories JSON with a
  Copy button, one sentence each on what it is for) and an Import card (file picker, the duplicate checkbox, preview summary, confirm). After a successful
  import: a summary of what was added and links to the dashboard and transactions. Reachable from the top menu
  ("Import & export", the fifth item). Redesign layout: "Export" and "Import" side by side from `lg` up; each export
  row has a format badge (JSON / CSV), title, one sentence and a pill download button; the import side is a dashed
  drop area ("Drop files here or choose files", accepts several), the chosen files as pills, then the preview card
  ("Ready to import · <format>", counts for transactions / transfers / duplicates skipped, new wallets and new
  categories, "Everything is saved in one step, or nothing is.", Cancel + "Import N entries").
  As built (redesign step 8): each side is a `<section>` with an 18px/800 `<h2>` over its card. Export rows: a
  44px `aria-hidden` format badge (the title carries a visually hidden "(JSON)" / "(CSV)"), title, one sentence, and
  the actions, which sit to the right of the text when the row is wide enough and wrap under it otherwise; the
  download links are 44px secondary pills (`<a download>`), "Copy to clipboard" is an accent text button beside the
  third one, its fallback text box takes a line of its own. Import: the drop area is a `<label>` around the visually
  hidden `<input type="file" multiple>` (named by "Drop files here or choose files", described by the hint line; its
  focus ring is drawn on the area); dropping files replaces the selection exactly as choosing them does. The chosen
  files are pills ("name · size", with a total line when there are several or a limit is exceeded); the longer
  format, limit and Spendee text moved into a closed "What can be imported" `<details>`. "Preview import" stays (the
  preview is still an explicit step; without JavaScript it cannot be pressed, and a line above it says why). The preview
  card's footer has Cancel (clears the preview **and** the chosen files, focus returns to the file input) and, when there
  is anything to import, "Import N entries" ("Import" when only wallets / categories would be created); with nothing to
  import the card says so (everything is already in the account, or the files have no rows below the header) and offers
  only Cancel. A
  category created under both kinds (Spendee's unpaired "Transfer") is listed with its kind. Problems use the same
  card shape with a `bg-danger-soft` band (heading in the text colour) and the line labels in `text-danger` on the
  surface; problems have no Cancel ("Fix the file, choose it again and preview" is the way on). Rendering is
  covered by `tests/import-preview.test.tsx`.
- Module layout: pure, dependency-free code for the formats in `src/lib/csv.ts` (parse / serialise) and
  `src/lib/backup-format.ts` / `src/lib/context-format.ts` (schema + types); `src/server/export.ts` and
  `src/server/import.ts` for the services (`buildBackup`, `buildContext`, `buildTransactionsCsv`, `previewImport`,
  `runImport`). Each importable format is one
  module in `src/server/import-formats/` (`backup.ts`, `transactions-csv.ts`, `spendee.ts`; the parsed form and
  shared helpers in `shared.ts`), registered in the `FORMATS` list in `src/server/import.ts`.

### As built

```ts
// src/lib/csv.ts (pure)
parseCsv(text, opts?: { delimiter?; maxRecords? }): { delimiter; records: { line; cells: string[] }[]; errors: { line; message }[] }
//   (a broken record is left out of `records`; reading resumes on the next physical line; blank rows are left out too)
detectDelimiter(text) / stripBom(text) / toCsv(rows, opts?: { delimiter?; bom? = true; newline? = "\r\n" })
escapeFormula(v) / unescapeFormula(v)
// src/lib/backup-format.ts (pure): BACKUP_APP, BACKUP_VERSION = 1, BACKUP_LIMITS, backupSchema (zod), types Backup…,
//   formatIssuePath(path) → "transactions[3].amountMinor", looksLikeBackup(text) /* first 256 chars: `{` + "app": BACKUP_APP */
// src/lib/context-format.ts (pure): CONTEXT_KIND = "context", CONTEXT_VERSION = 1, contextSchema (zod; strips unknown
//   fields), types ContextExport, ContextWallet, ContextCategory. Nothing in the app imports a context file yet; the
//   schema is there so it can be validated the same way when something does.
// src/lib/constants.ts: IMPORT_MAX_BYTES = 5 MiB, IMPORT_MAX_ROWS = 50 000, IMPORT_MAX_FILES = 50 — all for the whole
//   selection (shared by the browser check and the server); IMPORT_MAX_BACKUP_BYTES = 64 MiB (a selection that is one
//   backup, unpacked); IMPORT_MAX_REQUEST_BYTES = 65 MiB (= bodySizeLimit = proxyClientMaxBodySize),
//   IMPORT_TOO_LARGE_MESSAGE (src/proxy.ts → the panel), importTooLargeMessage(fileCount), backupTooLargeMessage(bytes,
//   zipName?), mayBeBackupFile(files) /* the browser's check: one .json or .zip */
//   ACTION_MAX_REQUEST_BYTES = 1 MiB + REQUEST_TOO_LARGE_MESSAGE (src/proxy.ts: every other action / form post)
// src/server/import-upload.ts: isZip(bytes), zipEntryHead(zip, name) → first 256 bytes | null, expandUploads({ name, bytes }[]) → { ok: true; files: ImportFileInput[] } | { ok: false; error }
// src/lib/dates.ts: resolveTimeZone(value) → { timeZone /* canonical IANA or "UTC" */; fallback }, dateInTimeZone(instantMs, zone)

// src/server/export.ts
buildBackup(userId, now?): Backup
buildContext(userId, now?): ContextExport   // every wallet + category (archived ones included, flagged), creation order; no ids
buildTransactionsCsv(userId, filters?: Omit<TransactionFilters, 'limit' | 'offset'>): string   // uses filterConditions
// src/server/import.ts
type ImportOptions = { skipDuplicates?: boolean /* default true */; timeZone?: string /* IANA, from the browser */;
  unpairedTransfersAsEntries?: boolean /* default false */ }
type ImportFileInput = { name: string; text: string }
type ImportInput = string /* one unnamed file, as before */ | ImportFileInput[]
type ImportProblem = { file?: string /* only with several files */; line?: number; path?: string; message: string }
type ImportNotice = { code: string; message: string; count?: number; file?: string }   // non-blocking, e.g. "amounts-rounded"
type ImportFileSummary = { name; format: ImportFormatId | null; formatLabel: string | null; rows: number | null /* null = not read */;
  duplicateOf?: string /* name of the identical earlier file */ }
type ImportPreview = { format: 'backup' | 'csv' | 'spendee' | null /* null also when files differ */;
  formatLabel: string | null /* "Spendee export"; "Spendee export + Transactions (CSV)" */; files: ImportFileSummary[];
  ok; transactionsToAdd; transfersToAdd; duplicateTransactions; duplicateTransfers;
  walletsToCreate: { name; currency; archived; group; described /* the file gives its balance + archived state */ }[];
  targetGroupId: number | null /* where a created wallet goes when the file names no group; null when nothing was planned */;
  groupsToCreate: string[]; categoriesToCreate: { name; kind; archived?: true }[]; manualRatesToAdd: number /* backup */;
  budgetsToAdd: number /* backup */; recurringToAdd: number; duplicateRecurring: number /* backup */;
  tagsToCreate: string[] /* tags the account lacks that added entries carry, plus a backup's listed ones */;
  problems: ImportProblem[] /* first 50 */; problemCount; notices: ImportNotice[] /* never affect ok */;
  unpairedTransfers: number /* Spendee transfer rows without a partner */ }
previewImport(userId, input: ImportInput, opts?): ImportPreview   // both read getUserTimeZone(userId) first
runImport(userId, input: ImportInput, opts?): ImportPreview & { imported: boolean }   // never throws for bad files
parseImportFiles(input, opts?, accountTimeZone?: string | null): { file: ParsedFile /* the merged selection */; files: ImportFileSummary[] }

// src/server/import-formats/shared.ts — the seam between formats and the shared planner
type ImportFormat = { id: ImportFormatId; label: string; detect(source: ImportSource): boolean;
  parse(source: ImportSource, ctx: ImportContext): ParsedFile;
  finalize?(combined: ParsedFile, ctx: ImportContext): void /* once per selection containing this format, after merging */ }
type ImportContext = { timeZone /* validated: account's, else browser's, else UTC */;
  timeZoneSource: 'account' | 'browser' | 'none'; timeZoneFallback: boolean /* browser sent an invalid zone */;
  unpairedTransfersAsEntries: boolean }
type ImportSource = { text /* as uploaded */; body /* BOM stripped, trimStart, non-empty */; csvHeader(): string[] /* lower-cased, lazy */ }
type ParsedFile = { format; walletMatching: 'by-position' | 'merge'; wallets: WalletSpec[]; categories: CategorySpec[] /* archived?, archivedAt?, detailsLoc?, color? */;
  manualRates?: ManualRateSpec[] /* backup: { currency; base; effectiveDate; rate; loc } */;
  budgets?: BudgetSpec[] /* backup: { category: index into categories | null (overall); currency; amountMinor; loc } */;
  recurring?: RecurringSpec[] /* backup: { kind; wallet; category; amountMinor; note; frequency; interval; startDate; endDate; nextDate; paused; loc } */;
  entries: EntrySpec[] /* EntrySpec.recurring?: index into recurring (backup) */; transfers: TransferSpec[]; transferLegs: TransferLeg[] /* halves to pair in finalize */;
  problems: ImportProblem[]; notices: ImportNotice[]; unpairedTransferRows: number; rowCount: number;
  tallies: Map<string, number> /* per-format counters summed over the selection, e.g. "rounded:RON" */ }
type Loc = { line?; path?; file?; fileIndex? /* internal ordering; stripped before reaching the UI */ }
type TransferLeg = { direction: 'out' | 'in'; wallet; currency; amountMinor; date; instant /* ms */; matchKey; note; bareNote; labels; loc }
type BrokenTransferRow = { direction; walletKey | null; currency | null; amountMinor | null; instant | null; matchKey | null; loc }
//   ParsedFile.brokenTransferRows; WalletSpec gains archivedAt?, groupLoc?, detailsLoc? (where the file describes it)
// src/server/import-formats/spendee.ts: parseSpendeeTimestamp(value, zone) → { date /* local date in zone */; instant; converted; shifted /* local date ≠ written date */ } | null,
//   TRANSFER_PAIR_WINDOW_MS = 10 000, UNPAIRED_TRANSFER_CATEGORY = "Transfer"
// helpers: readCsvTable (quoting errors, header → column map, missing columns, row limit, rows longer than the header), cellReader, specBuilder
//   (walletFor / categoryFor by key), currencyCell, check, normalizeWalletName / normalizeCategoryName
// src/server/import.ts: FORMATS = [backupFormat, spendeeFormat, transactionsCsvFormat] — first `detect` wins; the
//   native CSV accepts anything, so it is last. planImport / summarize / writePlan never look at `format`.
// src/lib/money.ts: parseDecimalRounded(input, currency) → { minor, negative, rounded } | null
//   (half away from zero on the decimal string + BigInt; used by provider formats, never for user input)
```

- One core: `parseImportFile` (size/empty checks, then the first registered format whose `detect` accepts the
  file parses it, with zod + the `_validate` helpers the services use) → `planImport`
  (one query each for the user's wallets, categories, grouped non-transfer entries and transfers-with-legs; the
  multiset is a `Map<key, count>` consumed per file entry) → `writePlan`. `runImport` re-parses and re-plans inside
  the same DB transaction it writes in; with any problem it writes nothing and returns `imported: false`. It first locks
  the account's `users` row (`FOR NO KEY UPDATE`, which does not hold up entries being saved), so overlapping imports of
  one account run one after the other and the second skips the entries of the first; a category's kind change waits for it
  too, like whatever else adds, renames or removes one. `previewImport` plans in a
  repeatable-read, read-only transaction.
  Inserts are chunked multi-row `INSERT`s (≤ 1000 rows); transfer ids come back from `RETURNING`, sorted (assigned
  in VALUES order). Measured on SQLite before the move to Postgres: 50 000 CSV rows (45 000 entries + 5 000 transfers, 2.5 MB) into a
  file-backed DB in ≈ 1 s; preview ≈ 0.1 s; re-import of the same file (all duplicates) ≈ 0.25 s. On PGlite (the
  test database, 2026-12): the app's backup of 50 000 entries (≈ 10 MB pretty-printed) is written in ≈ 0.5 s,
  previewed in ≈ 0.2 s and imported in ≈ 3 s (`tests/audit/IMPEXP-backup-size.test.ts`).
- Upload: two Server Actions in `src/app/(app)/data/actions.ts` (`previewImportAction(formData)`,
  `runImportAction(formData)` → `ImportActionState = { error?; fileNames?; preview?; result? }`). The FormData has
  one `file` entry per selected file, `skipDuplicates` (`off` turns it off), `unpairedTransfers` (`on` turns it on)
  and `timeZone` (`Intl.DateTimeFormat().resolvedOptions().timeZone`); both steps send all of them and the service
  re-validates everything. The confirmation also sends `groupId`, the preview's `targetGroupId` (see "Wallet groups").
  The panel (`<input type="file" multiple>`) keeps the chosen `File`s in state, lists them
  with their sizes, and sends a fresh `FormData` for each step (a `<form action>` would reset the file input after
  the preview). A preview reads the files, and the confirmation sends the contents it read, whatever became of the files
  since. A file that was saved again after it was chosen may be unreadable (Chromium always refuses it, WebKit when its
  size changed, Firefox reads the new contents), and a dropped folder is: the panel then names it and says to choose it
  again. The input is emptied when its picker opens, or choosing the same, corrected file would be no `change`. The
  preview lists the files with their detected format and row count (several files), shows
  `notices` under "Good to know" (also next to problems) and after a successful import, prefixes problems with their
  file, and shows the "Import unpaired transfers as income / expense" checkbox whenever `unpairedTransfers > 0` or
  it is on; toggling it re-runs the preview, choosing other files turns it off. Choosing other files or changing an
  option discards the preview, also one still being prepared (its late answer is dropped); while an import is being
  written the file input, the drop area and the duplicates option are disabled.
  `experimental.serverActions.bodySizeLimit = "65mb"` (one 64 MB backup + multipart overhead; this limit applies to
  all actions), and `experimental.proxyClientMaxBodySize = "65mb"` (with a proxy, Next.js buffers request bodies and
  silently truncates them past this size, 10 MB by default). The 5 MB / 50-file caps are checked in the browser
  (which allows the backup limit for one `.json` or `.zip` file, by name), again in the action (`file.size` sum,
  count; one upload over 5 MB is let through only if its first 256 bytes start like a backup, or it is a zip, and it
  is at most 64 MB), in `expandUploads` (unpacked sizes) and in the service (UTF-8 byte length + `looksLikeBackup`),
  with the same messages. A request over the body limit never reaches the action
  (Next.js refuses it, and the browser only sees "An unexpected response…"), so `src/proxy.ts` (matcher: `/data` with a
  `next-action` header) answers a POST whose `Content-Length` exceeds `IMPORT_MAX_REQUEST_BYTES` (= the body limit, 65 MiB)
  with a 413 `text/plain` body `IMPORT_TOO_LARGE_MESSAGE` ("The upload is too large: the selected files can be at most
  5 MB in total, or 64 MB for a single backup…"); the Next.js client turns exactly that content type into an Error carrying the body, and the panel
  shows it. Because the body limit is global, the same proxy holds every other Server Action / form post (any path
  but a `/data` action, the sign-in and register forms included) to `ACTION_MAX_REQUEST_BYTES` (1 MiB, Next's
  default; no other form posts a file or long text): a larger declared `Content-Length` gets a 413 `text/plain`
  `REQUEST_TOO_LARGE_MESSAGE` ("The request is too large."). Requests without a `Content-Length` are left to Next's
  limit (a reverse proxy may re-chunk a body). Anything else that makes the action call fail shows its known cause
  (`knownActionFailure`: the app was updated since the page was opened, or a proxy drops `Host`), else for a preview "The
  upload failed. Check your connection (and any proxy upload limit)…". An import that got no answer may be stored, and trying
  again with duplicates not skipped would add everything twice: "No confirmation from the server: the import may or may not
  have been saved. Preview it again with “Skip transactions that already exist” ticked to see what is missing."; the page is
  refreshed once the server answers. An import that was refused or got no answer is said over the page when /data has been left
  since. The panel's file input accepts `.zip` too, and the "What can be imported" disclosure links
  to the user guide `docs/IMPORTING.md` (on GitHub: the app does not serve its docs).
- Rules settled while building:
  - **Archived wallets**: an import never adds a *new* entry to a wallet that is archived in the account, or that is
    in an archived group (backup or CSV, either side of a transfer) — that is a line-numbered problem ("unarchive it
    first" / "is in the archived group “X” … Unarchive the group first"), mirroring the services. A wallet the import
    *creates* is never treated so, even when it goes into an existing archived group (its rows are a restore).
    Entries on it that are duplicates are skipped silently, so re-importing an export of an account with archived
    wallets still works and adds nothing. A wallet the import *creates* from a backup with `archived: true` (or a CSV wallet row with an `archived` date) gets
    its history inserted and is then archived — a restore, not new activity — on the file's date (`archivedAt` / the
    CSV date at 00:00 UTC), or as of the import when the backup has no `archivedAt`.
  - **Archived categories** follow the same rule: a new entry for a category that is archived in the account (backup,
    CSV or Spendee) is a problem at its line / path ("Category “Bills” (expense) is archived in your account, so
    nothing new can be added to it. Unarchive it first, or remove these rows."); duplicates are skipped silently;
    a category the import creates archived (backup `archived: true`, CSV category row with a date) gets its history
    and is then archived on the file's date (backup `archivedAt`, the CSV date at 00:00 UTC) or as of the import. When the
    wallet is archived too, only the wallet problem is reported for that entry. Two backup categories merged by case
    are archived only if both are (on the later date).
  - **Same-named wallets**: in a backup, the k-th file wallet with a given name + currency matches the k-th such
    wallet in the account (by id), so two "Cash · EUR" wallets survive a round trip. In a CSV a wallet *is* its name
    + currency: rows go to the matching active wallet (else the oldest archived one), and duplicate detection treats
    all same-named wallets of that currency as one, so re-importing the CSV of such an account adds nothing — except
    that a transfer **between** two same-named wallets of one currency cannot be expressed in a CSV: the export writes
    a row whose two sides are the same wallet, which the importer refuses ("A transfer needs two different wallets.
    Two wallets with the same name and currency cannot be told apart in a CSV: use the JSON backup to move such an
    account."), so the whole file is refused. A known gap of the format (DECISIONS); the backup carries such accounts.
  - Categories in a backup that differ only by case are merged into one. Unused categories travel in the backup
    (they are created); the CSV export writes category rows only for archived categories its rows use, but an import
    creates any category a (hand-written) category row describes. Unused wallets travel in both (the CSV as wallet rows, in an unfiltered
    export).
  - Decimal strings in a backup are optional; when present they must parse (`parseAmount`, wallet currency) to the
    minor units, otherwise the file is rejected at that path.
  - Transfers: same currency ⇒ the received amount may be omitted (backup `receivedAmountMinor`, CSV `to_amount`) and,
    if given, must equal the amount sent; different currencies ⇒ required. CSV `to_currency` defaults to `currency`.
    A category on a transfer row is a problem, and so is a filled `to_*` cell on an expense or income row.
  - CSV header: `date,type,wallet,currency,amount` are required (`category,note,to_wallet,to_currency,to_amount,group,archived,kind,tags`
    optional); `type` and header names are case-insensitive; rows whose cells are all blank are skipped; negative
    amounts are rejected with "amounts are positive; the type says which way the money goes".
  - Formula guard: export prefixes `'` to `wallet`, `category`, `note`, `to_wallet`, `group`, `tags` cells (the `tags`
    cell as a whole, before it is split) starting with `=`, `+`, `-`,
    `@`, tab, CR **or `'`**; import strips one leading `'` only when the next character is one of those. That makes it
    an exact round trip (`'quoted` → `''quoted` → `'quoted`; a hand-written `'quoted` stays as is).
  - Backup limits: 1 000 wallets, 1 000 categories, 50 000 transactions + transfers; raw strings ≤ 2 000 chars before
    the service rules apply. Unknown fields are ignored; `version` ≠ 1 is rejected with a message (newer vs unknown).
  - The CSV export lists rows oldest first; a transfer is included when either leg matches the filters (so a wallet
    filter includes transfers into it) and appears once.

## Tags

Purpose: free labels on entries that cut across categories ("holiday 2026", "reimbursable"), to find and total what
belongs together. Built 2026-11-25 (decisions in DECISIONS "Tags"). Tables `tags` and `transaction_tags` (see "Data
model"; migration `0007`).

### Rules

- Tags go on **expenses and income** only. Transfers are not tagged, and repeating rules carry no tags (an entry made
  by "Add" with Repeat gets the tags; the rule's later entries do not).
- A tag belongs to one user. Name: trimmed, inner whitespace collapsed, 1–40 characters, **no comma** (the form field
  and the CSV cell separate tags with commas), unique per user **ignoring case** (`lower(name)`, the unique index).
  The pure rules are in `src/lib/tags.ts` (`cleanTagName`, `tagNameProblem`, `splitTagInput`, `dedupeTagNames`,
  `tagListProblem`, `sortTagNames`, `joinTags`, `MAX_TAG_NAME_LENGTH` 40, `MAX_TAGS_PER_ENTRY` 10).
- An entry has **at most 10** tags; repeats ignoring case are dropped (the first spelling given wins).
- A tag is **created the first time it is used** (no separate "create" step); a name matching an existing tag ignoring
  case uses that tag and its spelling.
- Saving an entry **replaces its whole set** of tags, in the entry's DB transaction (a refused save changes neither).
  Deleting an entry removes its links; the tag stays (possibly unused) until deleted.
- **Renaming** a tag onto the name of another of the user's tags (ignoring case) **merges** them: the renamed tag's
  entries get the other tag (one link where an entry had both), the renamed tag is deleted, all in one DB transaction;
  the other tag keeps its spelling. Changing only the letter case of its own name is a plain rename.
- **Deleting** a tag takes it off its entries; the entries stay.
- Order wherever tags are listed: name lower-cased by code point (`compareTagNames` in `src/lib/tags.ts`, the same
  comparison as `compareCategoryNames`), then id (sorted in JS). An entry's tags in the same
  order.
- Every query is scoped by `userId`; another user's tag behaves like a missing one (the filter by it matches nothing).

### Services (`src/server/tags.ts`)

```ts
type TagView = { id; name; transactionCount }            // transactionCount: entries carrying it (all time, every group)
listTags(userId): TagView[]                               // by name ignoring case
getTag(userId, tagId, db?): TagView | null
renameTag(userId, tagId, { name }): { tag: TagView; mergedFrom: string | null }
//   VALIDATION / NOT_FOUND / CONFLICT (a concurrent creation of the name; try again) on field `name`; mergedFrom = the
//   renamed tag's old name when it was merged into `tag`
deleteTag(userId, tagId): { name; transactionCount }      // NOT_FOUND for a missing / another user's tag
normalizeTagName(value, field = "name"): string; normalizeTagList(value): string[]   // VALIDATION on `name` / `tags`
// internal: resolveTagIds / setEntryTags (entry services), missingTagNames (the names ensureTagIds will create: the
// import's preview) / ensureTagIds (import), loadEntryTags (one query per 10 000 entry ids) / loadAllEntryTags (backup)
```

Changed elsewhere: `TransactionView.tags`, `TransactionInput.tags` (create / update / `createRecurringEntry`, field
`tags`), `TransactionFilters.tagId` (`filterConditions`, so the list, `listDayTotals` and the CSV export), and
`getMonthTimeline`'s `tagId` (the day strip). `listTransactions` / `getTransaction` load the page's tags in **one**
query (not one per row).

### Screens

- **Entry form** (`EntryForm`, every variant: the Add dialog and page, both edit pages, the in-place editors on
  /transactions and wallet pages; expense / income only, not Transfer): a Tags field after the note
  (`TagsField`, `components/transactions/tags-field.tsx`). The base is **one text input** `name="tags"` (visually
  hidden label "Tags", placeholder "Tags, separated by commas (optional)", `maxLength` 1000), which is all there is
  without JavaScript and keeps the Add sheet one row taller. With scripts, once it is focused or has a value, the
  user's tags appear under it as toggle pills (`role="group"` "Your tags", `aria-pressed`, 44px tall below `sm`):
  the ones in the field first, then by use; while a name is typed after the last comma only tags containing it
  (`tagSuggestions`, at most 8). Clicking a pill adds the tag (replacing the typed piece when it was a search for
  that tag) or removes it (`toggleTag`); the pills stay once shown (WebKit does not focus a clicked button, so they
  are not hidden on blur). A line under them names the new tags ("New tag “beach”: created when you save.") or says
  more than 10 is too many. The action splits the field (`splitTagInput`; more than 1000 characters is refused) and
  a form without the field leaves an edited entry's tags alone; errors land on `tags` with the text echoed back.
  The field's text survives a Transfer ↔ Expense switch and "Manage categories" (draft field `tags`), and **"Keep
  open for another" keeps the tags** for the next entry (amount and note are cleared).
- **Day lists** (/transactions, wallet pages): the pills after the note (see /transactions → List).
- **/transactions**: tag filter `?tag=<id>[,<id>…]` (any of them; the multi-select Tag chip and the no-JS multiple
  select; the strip, the day totals, the count line, the month links, Clear and "Export CSV" follow it like the other
  filters). The search also matches tag names. Bulk edit adds or removes a tag on many entries (see /transactions →
  Selection mode).
- **/categories**: the **Tags** card below the category cards (`TagSection`,
  `components/categories/tag-section.tsx`): heading "Tags · N tags" (focusable, a `role="status"` line under it), a
  line on what tags are (or, with none, how to make one), then a row per tag (`ExpandableRow`: "#", name, "N
  entries"). The open row: "New name for “x”" (focused and selected) with the hint "Giving it the name of another
  tag merges the two.", Save / Cancel (`renameTagAction(tagId, prev, formData)` → "Renamed to “y”." / "Saved “y”." /
  "Merged “x” into “y”." with `merged: true`); under a divider "Delete x" (danger ghost button, `confirm()`,
  `deleteTagAction(tagId)` → "Deleted “x” and took it off N entries.") and "Show its N entries ›"
  (`/transactions?month=all&tag=<id>`; with a wallet group selected "Show its entries ›", since the list it opens is the
  group's and the count is not; "No entry carries it." when unused). A rename closes the row and returns focus
  to it; a merge or a deletion removes the row, so focus goes to the heading. Both actions revalidate the layout.
  Counts are all time and not narrowed by the wallet-group scope. No new route.

### Import and export

- **Native CSV**: optional column `tags`, the last one. Export: the entry's names joined with ", " (sorted), the
  formula guard applied to the whole cell. Import: the cell (guard removed) split on commas, cleaned, repeats dropped,
  each name valid and at most 10 (a problem at the line otherwise); missing tags are created and attached to the
  entries the import **adds**. Tags are **not** part of an entry's duplicate identity, and a row skipped as a
  duplicate does **not** add its tags to the existing entry ("import adds, never changes"); a tag only skipped rows
  name is not created. A `tags` cell on a transfer row is a **problem** ("Transfers cannot have tags; leave it
  empty."), as on wallet and category rows. A file without the column imports as before. Across files of one
  selection a tag is one tag per name ignoring case, as the database's `lower()` sees it (its unique index;
  JavaScript's `toLowerCase` differs for a few letters). The Statement Importer's CSV does not write the column.
- **Backup**: per transaction `tags` (names) and a top-level `tags: [{ name }]` with every tag of the account (unused
  ones survive a round trip); both optional, version 1. Import: names checked like the services (problems at
  `tags[i].name` / `transactions[i].tags`); a listed tag the account lacks is created even when unused; entry tags as
  for the CSV.
- **Preview**: `ImportPreview.tagsToCreate` (names), shown as "New tags: …", in the confirmation's differences and the
  success line ("Created 2 tags.").
- **Spendee**: labels stay appended to the note (see "Provider formats"); they never become tags.

### Demo data

Three tags on a few entries of both months: "friends" (lunch with Ana, dinner in Cluj), "Cluj trip" (dinner and taxi in
Cluj), "reimbursable" (software licences).

## Recurring entries

Purpose: rent, salary, subscriptions — an expense or income that repeats is entered once, and the app adds an
ordinary entry on each of its dates. Built 2026-11-25 (decisions in DECISIONS "Recurring entries").

### Rules

- A **rule** (`recurring_transactions`, see "Data model") belongs to one user and holds what each entry gets — wallet,
  kind (`expense` | `income`; no transfers), category of that kind, positive amount in the wallet's currency, optional
  note — and a schedule: `frequency` (`daily` | `weekly` | `monthly` | `yearly`), `interval` (every N, 1–99),
  `startDate`, optional inclusive `endDate`. `nextDate` is the next occurrence not yet turned into an entry (NULL once
  the rule has ended); `pausedAt` is set while paused.
- **Occurrences are counted from `startDate`** (`src/lib/recurrence.ts`, pure): occurrence k is `startDate` moved by
  k × interval days / weeks / months / years. Months and years clamp to the month's length, so a rule from the 31st
  lands on 28/29 Feb, 30 Apr… and back on 31 Mar; 29 Feb yearly lands on 28 Feb in other years. Nothing falls after
  `endDate` or after 2999-12-31.
- **No scheduler.** Due occurrences become entries the next time the user uses the app (see "The hook"). Catching up
  after an absence creates every missed occurrence, each on its own date, at most `MAX_OCCURRENCES_PER_RUN` (300) per
  rule per run; the rest follow on the next request.
- Created entries are **ordinary entries** with `transactions.recurringId` set: they count, filter, edit and delete
  like any other. Editing or deleting one does not affect the rule; **deleting the rule keeps its entries**
  (`recurringId` becomes NULL).
- **Editing a rule changes future entries only.** The kind cannot change. Keeping frequency, interval and next date
  keeps the anchor (`startDate`); changing any of them restarts the schedule at the new next date (`startDate :=
  nextDate`), which must then be today or later. An end date before the next date ends the rule; one before the
  anchor is refused. An ended rule continues when given a next date, also when it was paused before it ended.
  A next date the user **left as the form showed it** is not a change, even when the rule has moved on since (on that
  day every request, the save included, first makes the entry) or is paused with a next date that has passed: the form
  posts the date it was opened with (`shownNextDate`), and the rule then keeps its own next date, or with a new rhythm
  continues after today. A date the user did pick is taken, today included.
- **Paused rules create nothing and do not backfill.** Resuming continues from the first occurrence on or after the
  later of today and the stored next date (so pause + resume on one day never repeats today's entry); an occurrence
  on the day of resuming is created at once.
- **Archived wallet, wallet group or category:** when an occurrence falls due and the rule's wallet is archived, the
  wallet's group is archived or its category is archived, the rule is **paused** (no entry). The reason is shown with
  it (`blockedBy`, worked out at read time, not stored). Resuming is refused while the reason holds; after
  unarchiving, the user resumes by hand. Archiving alone does nothing until an occurrence is due.
- **Amount above the cap:** a rule whose amount is above `MAX_AMOUNT_MINOR` (only one saved before the cap existed;
  every write path refuses it now) is treated the same way: when an occurrence falls due it is paused with the reason
  "The amount is above the largest this app stores." (`blockedFix: "edit"`; the page adds "edit the amount, then
  resume", the archive reasons "unarchive it, then resume"). Editing it needs a valid amount; then the user resumes.
- **Categories:** a rule counts as **use** for the kind change (refused while any rule uses the category). Removing a
  category "moving its entries to" a replacement moves its rules too, in the same DB transaction; a category used
  only by rules needs a replacement as well. Messages say "used by 3 transactions and 1 repeating entry". With
  budgets: the rules move to the replacement but the removed category's budget does not (it goes with the category);
  a kind change blocked by a rule never reaches the budget removal that an allowed change does.
- **Wallets:** deleting a wallet without entries deletes its rules (the FK cascades); the Delete confirmation says so
  when it has any ("Its repeating entry is deleted with it."). Renaming or moving a wallet to another group keeps its
  rules.
- Every query is scoped by `userId`; another user's rule behaves like a missing one.

### The hook

`getCurrentUser()` (`src/lib/auth.ts`, React `cache`d per request) calls `materializeDueRecurring(user.id,
todayInZone(user.timeZone))` right after resolving the session. Every page (through `requireUser`), every Server
Action and the export route handlers reach the user through it before reading anything, and a layout and a page of
one render await the same cached promise, so the entries exist before either queries. When nothing is due it costs
one query (`user_id = ? and paused_at is null and next_date <= today`). Each due rule is caught up in **its own DB
transaction**: `SELECT … FOR UPDATE` on the rule row, re-check `paused_at` / `next_date` under the lock, check the
wallet / group / category (category read `FOR SHARE`) and the amount, insert the entries, set the new `next_date`, commit. Two
requests at once: the second waits on the row lock, then finds nothing left. A failure is logged and does not fail
the request. Mutations that change when a rule runs (create, edit, resume) catch the rule up inside their own DB
transaction with the caller's today (a Server Action's redirect renders in the same request, after the hook ran).

### Services (`src/server/recurring.ts`)

- `RecurringView = { id; kind; walletId; walletName; currency; categoryId; categoryName; amountMinor; note;
  frequency; interval; startDate; endDate; nextDate; pausedAt; status: "active" | "paused" | "ended"; blockedBy:
  string | null; blockedFix: "unarchive" | "edit" | null; entryCount }` (`status`: ended when `nextDate` is NULL, else paused when `pausedAt` is set).
- `listRecurring(userId): RecurringView[]` — active by next date, then paused, then ended; `getRecurring(userId, id,
  tx?): RecurringView | null`; `countRecurringForWallet(userId, walletId): number`.
- `createRecurringEntry(userId, input: TransactionInput, repeat: { frequency; interval?; endDate? }, today): {
  transaction: TransactionView; rule: RecurringView; added: number }` — validates the entry like `createTransaction`
  (`validateTransactionInput`, now exported from `transactions.ts`), inserts the rule (`startDate` = the entry's date,
  `nextDate` = the occurrence after it) and the entry with `recurringId`, then catches up to `today` (`added`), all in
  one DB transaction.
- `updateRecurring(userId, id, { walletId; categoryId; amountMinor; note?; frequency; interval; nextDate;
  shownNextDate?; endDate? }, today): RecurringView`; `pauseRecurring(userId, id)` (idempotent; an ended rule is left alone);
  `resumeRecurring(userId, id, today)` (VALIDATION with the reason while blocked); `deleteRecurring(userId, id)`.
- `materializeDueRecurring(userId, today, { limitPerRule? }): { created; paused }` — the hook.
- Errors use the fields `frequency`, `interval`, `endDate`, `nextDate` plus the entry fields (`walletId`,
  `categoryId`, `amount`, `date`, `note`).
- Changed elsewhere: `TransactionView.recurringId`; `CategoryWithUsage.recurringCount`; `deleteCategory` returns
  `movedRecurring` too; `usageText` / `deleteWalletConfirm` in `src/lib/usage-text.ts`.

### Screens

- **Add form, Repeat** (`EntryForm` prop `repeat`, passed only by `NewEntry`, i.e. the Add dialog and full page; not
  the edit pages or the inline editor; hidden for Transfer): after the Date block, one row "Repeat" + a select
  `name="frequency"` (Never — default — / Daily / Weekly / Monthly / Yearly). Any other choice adds, on the same
  wrapping row, "Every [N] <unit>" (`name="interval"`, default 1) and "Until" (a `DatePicker` with `allowEmpty`,
  `name="endDate"`, "No end date"), and, when the entry's date is in the past, "The date is in the past: saving also
  adds N more entries for the dates up to today." (`countOccurrencesAfter`, on the client, from the server's
  `today`; an emptied "Every" counts as the 1 it is saved as). Frequency, every and until are React state (they survive
  a refused save; a first render carrying a result starts from its echoed values, "Never" included) and part of the
  "Manage categories" draft; a "Keep open for another" save resets Repeat to Never. Without JavaScript
  only the select is there (every 1, no end) unless the page preselected a frequency. `?repeat=monthly` (any
  frequency) preselects it. `createTransactionAction` reads `frequency` ("never" / absent = a plain entry),
  `interval` and `endDate`, and calls `createRecurringEntry` with `todayInZone(user.timeZone)`; the dialog's message
  is "Added €950.00 to Housing, repeating every month on the 1st (and 2 later dates up to today)".
- **Marker:** in the day lists (`/transactions`, wallet page) an entry with `recurringId` shows a small loop icon
  after its category, with "(repeats)" for screen readers. Its open row's footer has a "Repeating entry" link to
  `/recurring#rule-<id>`.
- **/transactions header:** a secondary "Repeating" button (loop icon) linking to `/recurring`.
- **/recurring** ("Repeating entries"; not in `NAV_ITEMS`; null page at `@modal/recurring/page.tsx`): a "Transactions /
  Repeating entries" breadcrumb (as on a wallet's page), then the header with "New" (→
  `/transactions/new?repeat=monthly`; the page's `AddButton` goes there too); breadcrumb, header and list share one
  `max-w-3xl` column. One card
  listing the rules (`id="rule-<id>"`): dot by kind, category (`<h2>`), signed amount, "schedule in words · wallet ·
  note" (`describeSchedule`: "Every month on the 31st", "Every 2 weeks on Monday", "Every year on 29 February"), a
  badge Active / Paused / Ended with "Next 1 Dec 2026 · until … · 3 entries so far", the blocking reason when paused
  by an archive or an over-cap amount, and Pause or Resume (plain forms, hidden Resume while blocked), Edit, Delete (confirms; says the
  entries stay). Empty state "No repeating entries yet" with "New repeating entry".
- **/recurring/<id>/edit** (full page only; null page at `@modal/recurring/[id]/edit/page.tsx`): `RecurringForm`
  (`components/recurring/recurring-form.tsx`) — amount (`BigAmount`, the chosen wallet's currency), category pills
  (the rule's kind, plus its own archived one), wallet pills, Repeat (no Never) + Every N, "Next entry" (required),
  "Until (optional)", note, a line on what editing changes, Cancel / Save changes. Keyed per result; what was chosen
  before the scripts ran counts for the currency and the unit too (read from the fields once, on mount); errors on their
  fields; `updateRecurringAction(ruleId, prev, formData)` parses the amount with the chosen wallet's currency and
  redirects to `/recurring#rule-<id>`. `pauseRecurringAction`, `resumeRecurringAction`, `deleteRecurringAction` take
  `id` and redirect back (a refused resume or a missing rule just reloads). All revalidate the layout.
- **Wallet delete** (edit form and the wallet page's ⋯ menu): the confirmation names the rules that go with it.
- **Demo data:** monthly salary and rent from the 1st of last month are rules; their two entries each are linked.

## Wallet groups

Purpose: keep personal and business money apart in one account and look at each part on its own. Decided
2026-11-09 with the owner: **wallet groups** (not separate books), **user-defined** groups, **shared categories**.

### Rules

- A **wallet group** belongs to one user and has a name (same rules as other names: `normalizeName`, 1–40
  characters) that is unique per user **ignoring case**. Every wallet belongs to exactly one group
  (`wallets.group_id`, NOT NULL).
- **Every user has at least one unarchived group.** Registration creates the group `Personal`. The **default
  group** is the user's oldest unarchived group (lowest id); it is where a wallet goes when nobody chose a group
  (service default, import).
- Groups have an **order** (`position`): every list of groups (switcher, pickers, Wallets page) is by position, then
  id. A new group goes last; Move up / Move down swap a group with its neighbour among the groups of the same archived
  state (nothing happens at either end). Migration `0001` numbered existing groups 1..n per user by name ignoring
  case, i.e. the order they were shown in before.
- A group may have a **colour** from a fixed palette (`GROUP_COLORS` in `src/lib/group-colors.ts`: red, amber, green,
  teal, blue, violet — theme tokens `--group-<name>` in `globals.css`, light and dark), or none. It is chosen when the
  group is created or renamed and shown as a small dot (`GroupDot`, decorative) next to the group's name: the
  switcher (for the selected group: an `<option>` cannot hold one), the Wallets page group headings, the Groups card
  and the Archived groups section. The wallet pickers (native `<select>` / `<optgroup>`, pills with a text suffix)
  show no dot.
- Groups can be created, renamed and deleted. Only an **empty** group (no wallets, archived ones included) can be
  deleted, and never the user's last unarchived group (CONFLICT, with a message that says what to do: move or delete
  the wallets first / create or unarchive another group). An empty archived group can always be deleted.
- Groups can be **archived** and unarchived; never the user's last unarchived group (CONFLICT on `groupId`). An
  archived group is a hidden group, the same idea as an archived wallet:
  - it leaves the switcher and the group pickers (wallet form; the edit form still offers the wallet's own archived
    group, labelled "(archived)", so saving never forces the wallet out); a new wallet or a moved one cannot go into
    it (VALIDATION on `groupId`), nor can an import target it;
  - its wallets keep their own `archivedAt` but **count as archived wherever archived wallets are hidden**:
    `listWallets` without `includeArchived` leaves them out (so the Overview wallets card and balance totals, the
    month income / expense of the Overview totals, and the entry pickers skip them), and the wallet page shows a
    notice instead of the add buttons;
  - their history keeps counting wherever an archived wallet's history counts (Transactions list and day totals,
    month chart, insights, category usage, exports) — archiving a group, like archiving a wallet, never changes a
    past total;
  - a selected scope pointing at a group that is archived falls back to **All** (`getGroupScope`, and
    `selectGroupAction` refuses one);
  - its wallets take **no new entries**: `createTransaction` / `createTransfer` (and moving an entry onto such a
    wallet) are VALIDATION exactly as for an archived wallet ("This wallet is in the archived group “Business”.
    Unarchive the group first."; an entry already on it keeps it when edited), and an import treats them as archived
    (new rows are a problem naming the group, duplicates still skip);
  - the Wallets page lists archived groups (with All) in a closed "Archived groups" section, each with its wallets,
    Edit (rename / recolour without unarchiving), Unarchive and, when empty, Delete.
- A wallet's group can be changed at any time (wallet edit form); it moves the wallet with all its history.
  Several wallets can be moved at once into one group from the Groups card of the Wallets page, also into a group
  that is being created (`moveWalletsToGroup`, `createWalletGroup` with `walletIds`). Archived wallets can be moved,
  and so can wallets of an archived group, but nothing can be moved into an archived group.
  Nothing else about a transaction depends on the group.
- **Categories stay shared** by all groups. **Transfers between groups are allowed** (a business wallet paying a
  personal one) and are ordinary transfers.
- Groups do **not** change any balance or total rule; they only narrow which wallets a view looks at.

### Selecting a group (the scope)

- The top bar shows a **group switcher** next to the account menu, **only when the user has two or more unarchived
  groups**: "All groups", then each unarchived group by position, with the selected group's colour dot in front.
  With one unarchived group nothing in the interface changes (no switcher, no group field, no headings).
- The choice is stored in the cookie `et_wallet_group` (the group id; no cookie, an empty value, or an id that is not one
  of the user's unarchived groups means **All**). `sameSite=lax`, `path=/`, one year; never `Secure` (it is
  no secret, and a browser that holds a `Secure` one ignores a choice made over plain HTTP; the older `et_group` was
  `Secure` over HTTPS, hence the new name) and not `httpOnly` (the switcher reads it, see below). Set by
  `selectGroupAction` (`src/app/(app)/actions.ts`), which then calls `revalidatePath("/", "layout")` and goes back to the page it came from (`returnTo` through
  `safeReturnTo`). Works without JavaScript (a form with a submit button; with JavaScript the select submits on
  change and the button is visually hidden).
- The cookie is one for every open tab, and a navigation inside the app does not render the top bar again. So the
  switcher tells the other tabs which group it shows (a `BroadcastChannel`; nothing happens in a browser without one),
  when it opens and when that changes, and a tab that shows another one refreshes its page, so that the bar names the
  group the page is about. A tab that has only followed says nothing: a change is one refresh in each other tab. A page
  whose cookie changed while it was loading, when its switcher could not listen yet, notices that on its own: the
  layout passes the cookie it was made with, and the switcher compares it with `document.cookie`. Its form has
  `autocomplete="off"`, or the browser would put the old choice back after Back to a page that it loads again. The
  refresh keeps what is being typed in a form, except in the open row of an entry that is not in the group chosen (it
  leaves the list); a bulk selection starts over, being about another list.
- `getGroupScope(): Promise<{ groups: WalletGroupView[]; archivedGroups: WalletGroupView[]; selected:
  WalletGroupView | null }>` in `src/lib/group-scope.ts` (server-only, React `cache`, calls `requireUser()`) is the
  one place that reads the cookie. `groups` are the unarchived groups (what everything that offers a group uses),
  `archivedGroups` the archived ones, both by position; the pure `resolveGroupScope(all, cookieId)` does the split
  and the fallback. Pages pass `selected?.id` to the services as `groupId`.

What the scope narrows:

| place | with a group selected |
|---|---|
| Overview | wallets card, totals, month chart, insights, latest entries, the "All in <currency>" conversion and the currency list: only wallets of the group. The page title area names the group. |
| Transactions | the list, day totals, the month strip, the currency picker and the wallet filter's options: only the group's wallets. **An explicit `wallet` filter wins**: `?wallet=<id>` shows that wallet even when it is in another group. The CSV export link carries the same filters and also `group=<id>`. |
| Wallets | only the group's wallets (active and archived). With **All** and two or more groups, the cards are shown under one heading per group (group order: by position; wallets of archived groups are only in the "Archived groups" section). |
| Categories | the usage counts and month totals count only the group's wallets. The list of categories itself is not narrowed. |
| Reports | both views count only the group's wallets; the month view's per-group line is shown only under **All**. |
| Add / edit entry, wallet pickers | **not narrowed**: every active wallet of an unarchived group is offered (with two or more unarchived groups, in one `<optgroup>` per group, by position), so a cross-group transfer is possible. The default wallet of a new entry is the first active wallet of the selected group, if it has one. |
| Wallet page `/wallets/[id]`, edit pages | not narrowed (they show one wallet / entry). |
| Exports | backup and context export: always the whole account. Transactions CSV: narrowed only by an explicit `group` query parameter. |

### Data model

| table | columns |
|---|---|
| `wallet_groups` | `id`, `userId` → users (cascade), `name`, `position` (int NOT NULL, default 0), `color` (text, nullable), `archivedAt` (timestamptz, nullable), `createdAt`; index on `userId` |
| `wallets` | + `groupId` → wallet_groups (**restrict**), NOT NULL; index on `groupId` |

The Postgres schema starts at `drizzle/0000_*` with `wallet_groups` and `wallets.group_id` (NOT NULL) in place;
`drizzle/0001_wallet-groups-order-colour-archive.sql` adds `position`, `color` and `archived_at` and back-fills
`position` per user (1..n by `lower(name)`, then id: the old display order, hand-written `UPDATE … FROM (row_number()
…)`). `color` is not constrained in the database (the service checks it against the palette; a stored value the
palette no longer has reads as none). (The SQLite-era `0002` that back-filled a `Personal`
group per user was removed with the SQLite migrations; there is no upgrade path from those databases.)

### Services

`src/server/wallet-groups.ts`: `WalletGroupView = { id; name; position; color: GroupColor | null; archivedAt: Date |
null; walletCount; createdAt }`; `listWalletGroups(userId): WalletGroupView[]` (all groups, archived included, by
position, then id); `getWalletGroup(userId, groupId): WalletGroupView | null` (archived included);
`getDefaultGroupId(userId, tx?): number` (oldest unarchived); `createWalletGroup(userId, { name, color?, walletIds? })`
(last in the order; `walletIds` given and not empty: those wallets are moved into the new group in the same
transaction with the rules of `moveWalletsToGroup`, and a bad id creates no group; the returned `walletCount` is then
the number moved); `moveWalletsToGroup(userId, groupId, walletIds): { moved; movedIds }` (all or nothing, in one
transaction that locks the user's groups first; `groupId` through `getOpenGroupRow`, so NOT_FOUND for a missing or
foreign group and VALIDATION for an archived one, both on `groupId`; `walletIds` must be an array of positive
integers, 1 to `MAX_MOVE_WALLETS` = 200 after removing duplicates, else VALIDATION on `walletIds` ("Choose at least
one wallet." / "Choose at most 200 wallets at a time."); any id that is not one of the user's wallets is NOT_FOUND on
`walletIds` and nothing moves; archived wallets and wallets of an archived group may be moved; wallets already in the
group are left alone and not counted: `moved` is the number whose group changed, `movedIds` their ids); `renameWalletGroup(userId, groupId, { name, color? })` (`color` omitted = unchanged, `null` / `""` =
none); `moveWalletGroup(userId, groupId, "up" | "down")` (swap with the neighbour of the same archived state; a no-op
at the ends; tied positions from old rows are renumbered 1..n first); `archiveWalletGroup(userId, groupId)` /
`unarchiveWalletGroup(userId, groupId)` (idempotent; archive is CONFLICT for the last unarchived group);
`deleteWalletGroup(userId, groupId): void`; `seedDefaultGroup(userId, tx?)` (used by `registerUser`); internal
`getOwnedGroupRow(userId, groupId, tx?, field = "groupId")`, `getOpenGroupRow(userId, groupId, tx?, keepGroupId?)`
(also VALIDATION for an archived group other than `keepGroupId`), `nextGroupPosition(tx, userId)` and the SQL
fragment `walletInOpenGroupSql`. The mutations that check other groups (create, rename, move, archive, delete) lock
the user's group rows (`select … for update`) first. Errors use the fields `name`, `color`, `direction`, `groupId` and `walletIds`.

Changes to existing services (all `groupId` options are optional; omitted = all groups; a group of another user
behaves like an empty group — no rows, never an error, except in mutations, which throw NOT_FOUND on `groupId`):

- `WalletView` gets `groupId`, `groupName`, `groupPosition` and `groupArchived`. `listWallets(userId, {
  includeArchived?, groupId? })`; without `includeArchived` it also leaves out the wallets of archived groups.
- `createWallet(userId, { name, currency, initialBalanceMinor, groupId? })` (omitted → default group; an archived
  group is VALIDATION on `groupId`); `updateWallet(userId, walletId, { name, initialBalanceMinor, groupId? })`
  (omitted → unchanged; moving into an archived group is VALIDATION, keeping the current one is fine).
- `TransactionFilters.groupId?`, used by `listTransactions`, `listDayTotals`, `filterConditions` and the CSV
  export; ignored when `walletId` is set.
- `getDashboard(userId, { month, groupId? })`; `getMonthTimeline` / `getMonthInsights` opts `groupId?`
  (ignored when `walletId` is set); `listUserCurrencies(userId, { groupId? })`; `pickDefaultCurrency(userId, month,
  { groupId? })`; `listCategoriesWithUsage(..., { groupId? })` (keep the existing parameters, add the option).
- Import: a wallet created by an import goes into the target group — `previewImport` / `runImport` take an optional
  `groupId` (the selected scope; omitted → default group), validated as owned. The preview's "wallets to create"
  says which group. Backup JSON stays `version: 1` and gains an **optional** `group` (name) per wallet: the export
  writes it; the import puts a created wallet into the group of that name (matched ignoring case; created if
  missing and listed in the preview as a group to create), else into the target group. Existing wallets are never
  moved by an import. The backup also gains an **optional** top-level `groups: [{ name, color?, archived? }]` in
  display order (see "As built (order, colour, archive)").
- `registerUser` seeds `Personal` in the same DB transaction as the categories. The demo data
  (`src/server/maintenance.ts`) has two groups, `Personal` and `Business`, with at least one business wallet
  and some business entries plus one transfer between the groups.

As built (step 1, data model and services):

- The wallet-groups migration is part of the single Postgres `0000` migration (the SQLite-era `0002` is gone, see
  "Database"); it has no data to carry. `registerUser` seeds `Personal` for new accounts.
- `getWalletGroup` returns `null` for a non-numeric id (never throws); the mutations throw NOT_FOUND on `groupId`.
  `listWalletGroups` counts archived wallets in `walletCount`.
- Group narrowing is a condition on `wallets.group_id` (joined) or, in `filterConditions` and
  `listCategoriesWithUsage`, a subquery `wallet_id in (select id from wallets where group_id = ? and user_id = ?)`.
  `listCategoriesWithUsage` puts it in the `CASE` of its scoped figures (`scopeCount`, `monthCount`,
  `monthAmountMinor`), so categories without matching entries still appear with zeros and `transactionCount` stays
  account-wide (since the 2026-12 audit, CORE-1: with a group selected, a category used only in another group was
  offered plain Remove and the kind change, which the services then refused). An invalid (non-positive) `groupId` is VALIDATION on `groupId`; an id of another user
  is just empty.
- `getMonthTimeline` takes `groupId` (ignored when `walletId` is set); `getMonthInsights` takes `groupId` and no
  `walletId`. `getWalletMonth` is per wallet and unchanged. `getDashboard`'s `recent` list is narrowed too.
- Import: `ImportOptions.groupId`. `ImportPreview.walletsToCreate[]` gained `group` (name of its target group) and
  the preview gained `groupsToCreate: string[]` (groups only a backup can name, in file order). A group named by a
  backup is matched to an existing one ignoring case (the existing spelling is kept); two spellings in one file
  create one group with the first. `WalletSpec.group` is the normalized name (1–40 characters; a blank `group`
  counts as absent; too long is a problem on `wallets[i].group`). Only created wallets use the group; wallets that
  match an existing one never move.
- The backup writes `group` for every wallet. `GET /api/export/transactions` reads `group` straight from the query
  string (positive integer, else ignored); `buildTransactionsCsv` just passes `groupId` to `filterConditions`.
  The context export names each wallet's group and flags the wallets of an archived group as archived.
- The wallets form actions, the switcher and the pages are step 2 (below).

As built (step 2, interface):

- `src/lib/group-scope.ts` exports `getGroupScope`, `parseGroupCookie(value)` (positive integer or null) and
  re-exports `GROUP_COOKIE` (`"et_wallet_group"`), which lives in `src/lib/group-cookie.ts` so client code can import it.
  `selectGroupAction(formData)` reads `groupId` and `returnTo` (fallback `/`, not `/transactions`), validates the
  id with `getWalletGroup`, sets the cookie (`maxAge` one year) or deletes it, revalidates, redirects.
- `GroupSwitcher` is a client component (it needs `usePathname` / `useSearchParams` for `returnTo`); the layout
  passes plain `{ id, name }` objects. Before hydration the submit button ("Go") is visible; after it the button is
  not rendered (a hidden one would still take a Tab stop) and a change submits via `requestSubmit()` (`useSyncExternalStore` tells the two apart). The select is
  keyed on the selection, so a change remounts it; when the page shows the group a change in the switcher asked for
  (keyboard or pointer) and focus fell to the document, focus goes back to the select (`noteSwitcherChange` /
  `focusSwitcherAfterChange`, a one-shot; a page load, a navigation or a group pill on /reports never takes focus). `returnTo` drops the `page` and `wallet` query parameters: a new group starts on page 1,
  and a `wallet` filter would override the new group (an explicit wallet wins).
- Overview: the group name is appended to the small heading ("November 2026 · EUR · Business"); with a group that has
  no wallets the empty state reads "No wallets in <name>" under the group's name as the title; with archived ones only
  (and with All, once every wallet is archived) it is "No active wallets", "Every wallet in <name> is archived…" / "All
  your wallets are archived…" (all of them in archived groups: "Your wallets are all in archived groups. Create a new
  one or unarchive a group on the Wallets page."), never "Create your first wallet". Wallets and Transactions
  also say so in their empty states / descriptions; Categories says in its description whose amounts these are.
- Transactions: `anyAtAll` is scoped too, so an empty group shows "No transactions yet" rather than "No matching" (not
  with a `wallet` filter, which wins over the group).
  The inline row editor gets every wallet (`toWalletOptions`), not the narrowed filter options. `exportCsvHref(params,
  thisMonth, groupId?)` appends `group=<id>`.
- Entry pickers: `WalletOption.groupName` is set only with two or more unarchived groups; the transfer From / To
  selects render one `<optgroup>` per group (ordered by group position). A wallet of an archived group that an
  existing entry uses is offered as archived. The expense / income picker is a row of pills, which cannot be
  grouped, so each pill gets the group name as a muted suffix ("Till · Business"). `walletOptions` / `toWalletOptions`
  live in `transactions/form-options.ts`. `NewEntry` is async: a `wallet` search parameter wins, else the first active
  wallet of the selected group (by name), else the form's own default.
- Wallet form: `WalletForm` takes `groups` (the unarchived groups by position; on edit plus the wallet's own group
  when it is archived, labelled "Name (archived)") and `defaults.groupId`; the select is required and echoed after an error
  (the fields remount on every result, so `defaultValue` is applied). The parsers read an optional `groupId`: absent or
  empty → undefined, not a positive integer → field error "Choose a group.", an unknown / foreign id → the service's
  NOT_FOUND on `groupId`. `NewWallet` and `EditWallet` are async server components (they read the scope).
- Groups card (`components/wallets/groups-card.tsx`, client): the unarchived groups by position; rows are
  `ExpandableRow`s with the colour dot, the name and "N wallets", and (from two groups) Move up / Move down icon
  buttons beside the row's button (two plain `<form action={moveGroupAction.bind(null, id, dir)}>`, so they work
  without JavaScript; disabled at the ends). The panel renames in place and picks the colour (`ColorChoice`: radios
  named `color`, "None" plus the palette), offers "Archive <name>" (a `confirm()`) unless it is the last unarchived
  group, and "Delete <name>" (a `confirm()`) only for an empty group that is not the last unarchived one, otherwise
  it says why not. Between the rename form and the archive / delete block, an opened row has a "Move wallets here"
  form when some wallet is in another group: a checklist (`WalletChecklist`, checkboxes named `walletIds`) of the
  wallets not in this group, each with its name and, muted, its currency, group and "archived" when it is (by group
  order, then name; long names truncate), and a "Move here" button (`moveWalletsToGroupAction(groupId, prev,
  formData)`); a success closes the row and is announced in the card's status line, an error shows under the list.
  The "New group" form has the same colour radios: name, then a closed `<details>` "Move wallets into it" with the
  same checklist over every wallet (only when the account has a wallet), then Colour, then Add (on screen and in Tab
  order); a success resets the form, ticks included. The new-group form posts its Server Action as it is
  (`useActionDone(createGroupAction, …)`, the status line set from an effect), so it also works without JavaScript.
  The move form calls its action from a client wrapper, like rename (moving the last outside wallets in unmounts the
  form with the refreshed page, before an effect could run); a group's row only opens with JavaScript anyway.
  The page passes the card every wallet of the account (`listWallets` with `includeArchived`, no `groupId`, whatever
  the top bar selects) as `{ id, name, currency, groupId, groupName, archived }`. Actions: `createGroupAction(prev,
  formData)`, `renameGroupAction(groupId, prev, formData)`, `deleteGroupAction(groupId)`, `moveWalletsToGroupAction`,
  all `revalidatePath("/", "layout")`, success messages "Added the group “X”." (with wallets: "Added the group “X”
  with 2 wallets." / "with 1 wallet.") / "Renamed to “X”." / "Deleted the group “X”." / "Moved Bank to X." / "Moved 4
  wallets to X." / "Those wallets are already in X.". The ticked ids are parsed with zod (`walletIdsField`; a value
  that is not an id is "Choose at least one wallet." on `walletIds`) and echoed back in `values.walletIds`
  (comma-separated) after an error. No new route, so no new `@modal` page.
- Import: `previewImportAction` sets `opts.groupId` from the scope; `runImportAction` takes the group the confirmed
  preview resolved (`groupId`, its `targetGroupId`), because another tab may have switched the scope since. When that
  group is no longer one of the user's open groups nothing is imported and the message asks for a new preview.
  `ImportPanel` takes `groupCount`
  and `targetGroup` (the selected group, else the oldest) and, from two groups, says where created wallets go; not beside
  a preview, which names each wallet's group and keeps it when another tab switches the scope.
  `PreviewCard` takes `groupCount`: a created wallet is shown "Till · EUR in Business" from two groups or when a group
  is created; "New groups: …" is listed whenever `groupsToCreate` is non-empty and counts as something to import.

As built (order, colour, archive):

- Actions in `src/app/(app)/wallets/actions.ts`: `createGroupAction` / `renameGroupAction` read `color` through
  `groupColorField` (no field → undefined, i.e. unchanged on rename; `""` → none); `moveGroupAction(groupId,
  direction)` (a plain form action returning nothing: moves, `revalidatePath("/", "layout")`, `redirect("/wallets")`;
  a missing group or a bad direction just reloads); `archiveGroupAction(groupId)` / `unarchiveGroupAction(groupId)`
  (FormState, "Archived the group “X”." / "Unarchived the group “X”."). All revalidate the layout. What they and a
  Delete did is said in the Groups card's status line, also for a group of the "Archived groups" section, whose row is
  gone by then (`ArchivedGroupButton`; the section is passed to `GroupsCard` as its `children`).
- Backup: `buildBackup` writes `groups: [{ name, color, archived }]` in position order (array order = position). The
  backup parser reads it when present (`ParsedFile.groups`, backup only): names normalized like the service (a bad
  one is a problem on `groups[i].name`), duplicates ignoring case dropped (first wins), an unknown colour reads as
  none. On import every listed group the account lacks is created — empty ones too — before the groups only wallets
  name, after the account's own groups in the file's order, with its colour and archived state; groups the account
  already has are never changed (order, colour, archived: "import adds, never changes"). Files without `groups`
  import as before.
- `getDashboard`'s month flows use `walletInOpenGroupSql` next to `archivedAt is null`, so the Overview totals skip the
  wallets of archived groups exactly as they skip archived wallets.

### Screens

- **Group switcher** (`src/components/shell/group-switcher.tsx`): described above. Label "Group" for screen
  readers; the visible control shows the selected group's name or "All groups", with the selected group's colour dot
  in front. It gets the unarchived groups (`{ id, name, color }`) by position.
- **Wallet form** (new and edit, dialog and full page — change the body components): a "Group" select (field
  `groupId`) when the user has two or more groups, default = the selected group, else the default group. With one
  group, no field (the service default applies on create; edit leaves it unchanged).
- **Wallets page**: a "Groups" card below the wallet cards, always shown (this is where the second group is made):
  each unarchived group with its colour dot, wallet count and Move up / Move down, inline rename / colour, archive
  and delete in the style of the Categories rows (archive and delete only offered when allowed), "Move wallets here"
  (tick wallets of other groups and move them in at once), and a "New group" input with colour radios and an
  optional "Move wallets into it" list. With All, below it a closed `<details>` "Archived groups · N" (`ArchivedGroups`, server):
  each archived group by position with its dot, wallet count, Move up / down among the archived groups, Edit
  (`ArchivedGroupEditor` from `groups-card.tsx`, client: a toggle that mounts the Groups card's rename / colour form on
  a line of its own; focus into the name on open and back to the toggle on Cancel / Save, a save announced next to
  it; needs JavaScript), Unarchive, Delete when empty (a `confirm()`), and its wallets (links to the wallet page, currency, entries, balance,
  "archived" for a wallet that is archived itself). Group actions live in
  `src/app/(app)/wallets/actions.ts` and call `revalidatePath("/", "layout")` (the switcher is in the layout).
- **Overview / Transactions / Categories**: as in the scope table. When a group is selected and it has no
  wallets, the pages show their normal empty states.
- **Import** (`/data`): see "Import / export"; new wallets go into the selected group, and from two groups the panel
  says so and the preview names each wallet's group and the groups to create.

## Reports

The other views show one month; `/reports` shows one year (the default) or, behind its period dropdown, one month
by category. The year view was added 2026-11-25, the month view 2026-12-02.

### Rules

- **Period**: `?month=YYYY-MM` (valid, `isValidPeriodMonth`: from 1901-01) → the month view of that month; a month after the current
  month (the account's today, `todayInZone`) is clamped to it. A valid `month` wins over `year`. Otherwise the year
  view (`?year=`, below); `/reports` with no parameters is the current year. `resolveReportPeriod`.
- **What counts**: expenses and income only (transfers never count, as everywhere), dated in the year (or month), on every
  wallet of the selected currency — archived wallets and archived categories included (it is history) — narrowed
  to the selected wallet group (the scope, as on the Overview). Future-dated entries of the year count in the
  year's totals, the chart and the tables, like the Overview's month figures (the month view: in its totals, its
  category rows and its group sums).
- **Converted view**: the Overview's rule and controls. `?view=only` → only wallets in the currency; "All in
  <currency>" (default when a wallet, archived included, is in another currency) → every currency, each day's sums
  converted at that day's rate (`tableFor`: provider rate, else the user's own). The totals, the months and the
  comparison add sums per date, kind and currency, each rounded once (as the Overview, so the same month has the same
  converted total on both pages); the category and group rows convert their own sums per category / group
  (`convertedSums`), so a row equals the category on /categories and the group's own report, and the
  rows may differ from the total by a minor unit. A currency without a rate is left
  out and named (`monthConversionNotes`, `ratesNeeded`, "Enter a rate for …"). One `getConversion(userId,
  <previous year>-01-01, <year>-12-31)` serves the year view (the month view: `getConversion(userId, <first day of
  the previous month>, <last day of the month>)`, as the Overview): `getDailyRates` asks the provider for one range (a week
  before the previous year's 1 January to `min(31 Dec, today)`), only for the days not stored yet, so a year is at
  most **one** provider request and none once stored (a past day fetched after it ended is final). Checked live
  on 2026-11-25: Frankfurter answers a 23-month range with every business day (486 days × 30 currencies).
- **Comparison**: a past year against the whole previous year. The current year against **the same period** of the
  previous year: 1 January to today against 1 January to the same date a year earlier (`addMonths(today, -12)`, so
  29 Feb → 28 Feb). Entries dated after today are then in the year's totals but not in the compared figure; the
  card says so ("€88.00 by 25 Nov vs …").
- **Month comparison**: a past month against the whole previous month. The current month against **the same days**
  of the previous month: the 1st to today against the 1st to `addMonths(today, -1)` (the day clamped to the previous
  month's last day: 31 Mar → 28/29 Feb). January compares with December of the previous year (named "December
  2025"; a month of the same year is named alone, "October"). Future-dated entries: as for the year.
- **Year**: `?year=YYYY` (four digits, `FIRST_PERIOD_YEAR` = 1901 or later: the view also reads the year before),
  default the current year in the account's time zone (`todayInZone`); a later year is clamped to the current one,
  anything invalid (1900 included) is the current year. No stepping into the future or before 1901.
- **Currency**: `resolveOverviewCurrency` — a held `?currency=` (archived wallets included) wins, else the currency
  with the most expense + income entries in the year (`pickDefaultCurrencyBetween`, the same rule as
  `pickDefaultCurrency` over a date range), else (only archived wallets) their first currency by code. The month
  view: the same with `pickDefaultCurrency(userId, month, { groupId })`.
- **Wallet group**: the scope narrows both views. The month view also sums each wallet group's amounts (archived
  groups included), for the group line under "All groups".

### Services

```ts
// insights.ts (shared helpers, exported for reports.ts; behaviour unchanged)
pickDefaultCurrencyBetween(userId, from, to, opts?: { groupId? }): string | null   // pickDefaultCurrency over [from, to]
currencyConditions(userId, currency | null, narrow?)  converter(to, convert?)          // the month services' own helpers

// reports.ts
type YearTotals = { incomeMinor; expenseMinor; netMinor }
type ReportCategoryRow = { categoryId; name; archived: boolean; months: number[] /* 12, Jan first */; totalMinor }
getYearReport(userId, { year: 'YYYY'; currency; today: 'YYYY-MM-DD'; groupId?; convert?: Conversion }): {
  year;
  totals: YearTotals;                                  // every entry dated in the year
  months: (YearTotals & { month: 'YYYY-MM' })[];       // 12
  comparison: { previousYear; through: { current; previous } | null;   // null for a past year
                current: YearTotals; previous: YearTotals };            // current year: both run to `through`
  expenseCategories: ReportCategoryRow[]; incomeCategories: ReportCategoryRow[];   // amount ≠ 0 only; largest
                                                       // total first, then compareCategoryNames, then id
  missingCurrencies?: string[];                        // with convert only
}
// Invalid year → VALIDATION (field year); currency → (field currency); today → (field date). One SQL query:
// sums per date, kind, wallet currency and category over the previous and the shown year; everything else in JS.

type MonthCategoryRow = { categoryId; name; archived: boolean; color: GroupColor | null /* outside the palette → null */; totalMinor }
getMonthReport(userId, { month: 'YYYY-MM'; currency; today: 'YYYY-MM-DD'; groupId?; convert?: Conversion }): {
  month;
  totals: YearTotals;                                  // every expense / income dated in the month
  comparison: { previousMonth: 'YYYY-MM';
                through: { current; previous } | null;  // current month: today and addMonths(today, -1); past: null
                current: YearTotals; previous: YearTotals };            // current month: both run to `through`
  expenseCategories: MonthCategoryRow[]; incomeCategories: MonthCategoryRow[];   // amount ≠ 0 only; largest
                                                       // first, then compareCategoryNames, then id
  groups: { groupId; expenseMinor; incomeMinor }[];    // per wallet group with an amount in the month, by group id
  missingCurrencies?: string[];                        // with convert only, sorted
}
// The same rules as getYearReport. Invalid month → VALIDATION (field month); currency → (field currency); today →
// (field date). One SQL query: sums per date, kind, wallet currency, category and wallet group over the previous and
// the shown month; everything else in JS.
```

`src/lib/reports.ts` (pure): `isValidYear`, `resolveReportYear(requested, maxYear)`, `yearMonths(year)`,
`reportsHref(year, currency | null, maxYear, view)` (`/reports?year=…&currency=…&view=only`, the current year and
the default view left out), `comparisonThrough(year, today)`, `periodLabel(date)` ("1 Jan – 25 Nov"),
`percentChange(current, previous)` (whole percent, null when previous is 0), `comparisonSub(…)` (the line under a
total; `previousLabel` names the previous period: "2025" or "October"), `wholeUnits(minor, currency)` (table cells:
"1,235"), `compactMoney(minor, currency, { signed? })` ("€1.2K"). For the month view: `resolveReportPeriod({ month,
year }, today)` → `{ kind: 'year'; year } | { kind: 'month'; month }`, `reportsMonthHref(month, currency | null,
view)` (`/reports?month=…&currency=…&view=only`; `month` always present, a null currency and the default view left
out), `monthComparisonThrough(month, today)`, `monthPeriodLabel(date)` ("1 – 2 Dec", "1 Dec" on the 1st),
`previousMonthLabel(previous, month)` ("October", "December 2025").

`src/lib/category-split.ts`: `foldSegments(segments, limit = 8)` → `{ shown; rest: { segments; amountMinor;
fraction; percent } | null }`: with `limit + 1` or fewer all are shown; with more, the first `limit` and the rest
(their percent the sum of their whole percents, so the list still adds up to 100).

### Screen

- **/reports** ("Reports", in the main menu between Categories and Import & export; `@modal/reports/page.tsx`
  returns null). `PageHeader` "Reports" with "2026 · EUR" or "November 2026 · EUR" (+ " · <group>") under it; the
  actions: `PeriodSwitcher`, the `CurrencySwitch` (Overview rule for showing it) and the `ConvertSwitch` (when another
  currency is held), all keeping the period. `ConversionNotes` under the header. No wallets → "Create your first
  wallet" (or "No wallets in <group>"). A period with no counted entry → an empty state "No entries in 2024" / "No
  entries in March 2024" (no chart, no tables, no cards); when there are entries but their currency has no rate,
  "Nothing to show for March 2024" and "No income or expense dated in March 2024 could be converted into EUR."
- **Period dropdown** (`components/reports/period-switcher.tsx`, client; props are plain data: `period`, `maxMonth`,
  `currency` (only when it came from the URL), `view`): a bordered control — previous arrow (plain link, 44px), the
  label button, next arrow (inert at the current year / month). Year view: "2026", the arrows step years (1901 to the
  current year). Month view: "November 2026", the arrows step months (not past the current month, not before
  1901-01). The label is a
  button with a small down `ChevronIcon` (`aria-haspopup="dialog"`, `aria-expanded`, named "2026, choose a
  period" by `aria-label`: a visually hidden span gave "2026 , choose a period" in a flex button) opening a `Popover` (`role="dialog"`, "Choose a period") with a `MonthGrid` (max the current month; the
  month view's month selected) and its `yearAction` "Whole year" for the shown year (pressed when the year view
  shows that year). A month → `reportsMonthHref`; "Whole year" → `reportsHref`. Escape closes it and returns focus
  to the label (`Popover`). Quick links beside it, the no-JavaScript path: year view → "This month" (and "This year"
  for a past year); month view → "All of 2026" (the month's year) and, for another month, "This month".
- **Totals**: a muted `<h2>` "2026 so far, against the same period of 2025 (1 Jan – 25 Nov)" or "The whole of 2025,
  against 2024", then three `InsightCard`s — Income (income tone), Expenses, Net (signed, `toneOf`) — each with
  `comparisonSub`: "vs €9,100.00 in 2025 · +12%" (net: "vs +€900.00 in 2025", no percentage), "nothing in 2025"
  when there was nothing ("nothing by 25 Nov 2025" for the current year, compared to that day only). Two columns on phones (Net spans both), three from `sm`.
- **Month by month** card (`components/reports/year-chart.tsx`): legend (Income · Expenses · Net (own scale)), then
  twelve columns each with two bars from a shared baseline — income `bg-income`, expenses `bg-accent` — on one scale
  (the largest month; its compact amount labels the top-left), 150px tall (220px from `sm`); a month with nothing
  shows a 2px `--border` stub. Months after the current one are not yet happened: `--chart-future` stubs, muted
  labels, no link. Under the month labels, a 40px row of net bars around a dashed midline (up `bg-income`, down
  `bg-expense`, on their own scale) and, from `sm`, the net per month in compact form ("+€1.2K", income / expense
  text). Every month that has begun is a link (the whole column height, under the drawing, which is
  `pointer-events-none`; hover shades the column) to that month's report (`reportsMonthHref(month, currency, view)`),
  named "March 2026: income …, expenses …, net …. Open the month's report" (`title`: the figures).
  The bars are a `role="img"` with a summary ("Income and expenses per month in EUR, 2026. Most spent: Aug, …. Most
  income: …. December has not happened yet."); a visually hidden table lists Month / Income / Expenses / Net
  ("Not yet" for later months).
- **Expenses by category**, then **Income by category** (`components/reports/category-year-table.tsx`): a card per
  kind, a real `<table>` (`sr-only` caption): Category, Jan … Dec, Total; one row per category with an amount in
  the year (largest first; "archived" under an archived one's name), a Total row. Cells are whole units of the
  currency, no symbol (the line under the heading says "EUR, whole units"); income amounts in `text-income`. A
  non-zero cell is a link (≥ 44px tall) named "Food, March 2026: €123.45" (exact, also its `title`) to
  `/transactions?month=2026-03&category=<id>&currency=EUR` (+ `view=only`); a row total links to the category over
  the whole year (`from` / `to`), a month total to `month` + `kind`. Zero cells are a muted dash ("nothing" for
  screen readers). **Phones**: the table scrolls sideways inside its card (`overflow-x-auto`, the scroller is
  `relative` so the `sr-only` caption cannot widen the page), the category column is `sticky` on `--surface`, and
  the line under the heading adds "scroll sideways for every month" below `md`. The page itself never scrolls
  sideways (`e2e/reports.spec.ts`, `e2e/layout.spec.ts`).

**The month view** (`?month=`), top to bottom:

- **Totals**: a muted `<h2>` "The whole of October 2026, against September" or "December 2026 so far, against the
  same days of November (1 – 2 Dec)" ("1 Dec" on the 1st), with a plain link "Day by day on the Overview"
  (`overviewHref(month, currency, …, "/", view)`) at the right of the same line; then the three `InsightCard`s as in
  the year view, `comparisonSub` naming the previous month ("vs €1,200.00 in October · +12%", "nothing in October" or,
  for the current month, "nothing by 2 Nov 2026"; "€88.00 by 2 Dec vs …").
- A grid, one column below `lg`, three from `lg` (`items-start`): **Where it went** spans two, **Income** the third.
- **Where it went** (`MonthBreakdown`, `components/reports/month-breakdown.tsx`, server; the "Month by month" card
  style): the heading and, right, "All categories" → `/categories` for the same month, currency and view.
  - **Group line**, only when no group is selected and (two or more unarchived groups, or an archived group with
    spending this month): a wrapping list ("Spending by wallet group") of every unarchived group by position — a
    pill button (transparent, `--border` outline, 36px from `sm`, 44px on phones) with its `GroupDot`, name and the
    month's expenses (`tabular-nums`; zero muted), inside a form posting `selectGroupAction` (`groupId`, `returnTo`
    the current reports URL), named "Show only Personal, €1,840.00 spent" — then archived groups with spending as
    plain text ("Old · archived €40.00"), so the line adds up to the total.
  - The **split bar** (`SplitBar`, as on /categories).
  - **Rows**: an `<ol>` of the expense categories with spending from `spendingSplit()` (ramp colour, exact fraction,
    whole percents adding up to 100, "<1%"). Each row is one link (≥ 44px, hover `--surface-open`, focus ring) to
    `listHref({ page: 1, currency, view, month, categories: [id] })`: ramp swatch, the category's colour dot, name
    (semibold, truncates; "archived" after an archived one), then right-aligned fixed-width columns — percent
    (muted), a share bar (track `--surface-muted`, fill in the ramp colour at the exact fraction, `aria-hidden`, from
    `sm`) and the amount (semibold). Named "Housing, €900.00, 37% of the month's spending".
  - **Fold** (`foldSegments(segments, 8)`): with ten or more categories, the first eight, then a `<details>` whose
    `<summary>` is a row of the same columns (a down chevron that turns when open, "6 more categories", their percent
    and amount; native marker hidden, focus ring) revealing the rest in place (`<ol start="9">`). No JavaScript.
  - Only income this month: "Nothing spent in November 2026 in EUR." ("in EUR" dropped when every currency is
    counted).
- **Income** (`MonthIncome`, same file and card style): rows (links to the same filtered list) with the round
  `bg-income` dot, the colour dot, name, percent of the month's income and the amount in `text-income`; all shown.
  Nothing → "No income in November 2026."
- Phones (375px): one column, nothing scrolls sideways, targets ≥ 44px; the share bars are hidden below `sm`.

## Deployment — self-hosted with Docker

The app is meant to be self-hosted by anyone (homelab, VPS) from a single container. There is no dependency on
Vercel or any hosted platform; remove any create-next-app Vercel boilerplate (README text, "Deploy" links, logos).

- `next.config`: `output: 'standalone'` (+ `outputFileTracingIncludes` for `drizzle/**` and
  `scripts/reset-password.mjs`, so the migrations are inside `.next/standalone/drizzle` and the script in
  `.next/standalone/scripts`). The standalone server still needs `.next/static` → `.next/standalone/.next/static`
  and `public/` → `.next/standalone/public` copied in (Next's standard standalone step). `public/` holds the
  home-screen icons (`apple-touch-icon.png`, `icons/`) and a `.gitkeep`. `pg` is in `serverExternalPackages`; it is pure JavaScript and is traced into
  `.next/standalone/node_modules` like any other dependency.
  No telemetry (`NEXT_TELEMETRY_DISABLED=1` in the image).
- **Runtime configuration is environment-only** (documented in `.env.example` and `docs/SELF-HOSTING.md` → Settings):
  - `DATABASE_URL` — a `postgres://` / `postgresql://` URL. **Required in production** (the first DB use throws "DATABASE_URL
    is not set"); in development it defaults to `postgres://expenses:expenses@localhost:5433/expenses`. The Compose
    files build it from `POSTGRES_PASSWORD` (a Compose variable, default `expenses`).
  - `COOKIE_SECURE` — `auto` (default: mark the session cookie `secure` only when the request arrived over
    HTTPS, judged by `x-forwarded-proto`; the plain one has another name, see Auth), `true`, or `false`. Many homelabs
    serve plain HTTP on the LAN; a hard-coded `secure` cookie would silently break sign-in there.
  - `TRUST_PROXY` — unset / `false` (default; also `0`, `no`, `off`, and anything not recognised), `true`, or a whole
    number N from 1 to 999: which `X-Forwarded-For` hop is the client for the per-address sign-in limit (Auth →
    "Rate limiting"). The Compose files pass `${TRUST_PROXY:-false}` (`deploy/compose.yaml`) / `"false"`
    (`docker-compose.yml`).
  - `ALLOW_REGISTRATION` — `true` (default) or `false`. When `false`, `/register` shows a "registration is
    disabled" message and the register action refuses, so an instance exposed to the internet can be closed
    after its accounts exist.
  - `EXCHANGE_RATES` — `true` (default) or `false`. When `true`, the server requests reference rates from
    `api.frankfurter.dev` for the "All in <currency>" views and keeps them in the database; `false` makes no
    outbound request (the user's own rates on `/rates` still apply).
  - `PORT` (default 3000), `HOSTNAME` (`0.0.0.0` in the image).
- Migrations are applied automatically at startup, so the migrations folder must be resolvable in the
  standalone build (resolve from `process.cwd()`, overridable with `MIGRATIONS_DIR`) and copied into the image.
- `GET /api/health` → `200 {"status":"ok"}` after a trivial DB query (`503` if the DB is unreachable); public, no auth.
- **A reverse proxy that does not pass `Host` (`src/proxy.ts`, `src/lib/origin-check.ts`).** Next.js refuses every
  Server Action whose `Origin` host differs from the request's host (first `X-Forwarded-Host` hop, else `Host`) with
  a bare 500 and the log line "`host` header with value … does not match `origin` header …" — what a proxy that
  rewrites `Host` to `localhost:3000` causes. The proxy file repeats that comparison for POSTs that are Server
  Actions (a `Next-Action` header, or a `multipart/form-data` / `application/x-www-form-urlencoded` body) and, on a
  mismatch, logs `[origin-check] Refused a form post to <path>: the browser's Origin "<host>" does not match the
  host "<host>". A reverse proxy in front of the app must pass the original Host header or set X-Forwarded-Host
  (docs/SELF-HOSTING.md, "Behind a reverse proxy").` and answers 403: for a fetch action a `text/plain` body with
  `HOST_MISMATCH_MESSAGE` (the Next.js client throws it as the error message; a form of the signed-in app shows it like
  any refusal, signing in and registering through `src/app/error.tsx`, the app's error boundary, under "Request refused"), for a form
  post without JavaScript a small self-contained HTML page with the same text. Everything else passes through
  unchanged. `serverActions.allowedOrigins` is not configured (the check would have to honour it too).
  The other failure with a known cause is a form sent from a page that was opened before the app was updated: the server
  does not know its actions any more. `knownActionFailure(err)` (`src/lib/action-failure.ts`) gives the message for
  both, or null; the forms, the import panel and the error page show it. The error page then says "This page is out
  of date" with a "Reload" button. `src/app/error.tsx` shows "Something went wrong" + "Try again" (`retry()`) for any other error.
- **Password reset script.** The image also holds `/app/scripts/reset-password.mjs` (see Auth → "Forgotten
  password"); the Dockerfile copies it and fails the build if `node_modules/pg` is missing from the standalone output.
- `Dockerfile`: multi-stage on `node:26-bookworm-slim` (a literal `FROM node:26-bookworm-slim AS base` that the
  `deps`, `build` and `runner` stages start from, so Dependabot can read it), final stage runs the standalone server as a non-root user,
  `EXPOSE 3000`, `HEALTHCHECK` on `/api/health`. The image is pure JavaScript (`pg` has no native module), so it
  builds for `linux/amd64` and `linux/arm64` without per-platform steps. No `/data` volume and no `DATABASE_URL`
  default in the image (the app requires `DATABASE_URL` in production). As built: deps stage runs `npm ci`;
  runner uses the base image's `node` user (uid/gid 1000), copies `drizzle/` to `/app/drizzle` explicitly
  (`MIGRATIONS_DIR=/app/drizzle`), and the healthcheck is a `node -e` fetch (no curl/wget in the image).
- `docker-compose.yml` (source build) and `deploy/compose.yaml` (prebuilt image): two services. `db` is
  `postgres:${POSTGRES_VERSION:-17-alpine}` (follows major 17 unless the Compose variable names an exact release
  such as `17.12-alpine`; `restart: unless-stopped`; named volume `pg-data` at
  `/var/lib/postgresql/data`; `POSTGRES_USER=expenses`, `POSTGRES_DB=expenses`, `POSTGRES_PASSWORD:
  ${POSTGRES_PASSWORD:-expenses}`; healthcheck `pg_isready -U expenses -d expenses`; **no host port published**,
  so the default password is reachable only from the Compose network). The app service has `depends_on: db:
  condition: service_healthy`, `DATABASE_URL: postgres://expenses:${POSTGRES_PASSWORD:-expenses}@db:5432/expenses`
  (the password must be URL-safe: `db` gets it as written, the app decodes it from the URL), the port mapping, the other env vars above with their defaults and
  `restart: unless-stopped`. There is no `expenses-data` volume any more. `docker compose up -d` must be all a user
  needs, with no `.env` (default password).
- **Backup services** (identical in both Compose files; `tests/ops.test.ts` keeps them in step). Two services share
  one definition through a YAML anchor (`backup: &backup`, `backup-scheduled: <<: *backup`): image
  `postgres:${POSTGRES_VERSION:-17-alpine}` (always the same as `db`), `depends_on: db` healthy, `PGHOST=db` /
  `PGUSER` / `PGDATABASE` / `PGPASSWORD` from `POSTGRES_PASSWORD`, bind mount `${BACKUP_DIR:-./backups}:/backups`,
  and one `sh` script that the container's `BACKUP_INTERVAL_HOURS` switches between one dump and a loop.
  - **One run** (`backup_once`, both services): removes `expenses-*.partial` files untouched for an hour (left
    by a killed dump; younger ones may belong to the other service); counts the accounts (`to_regclass('public.users')`,
    then `count(*)`): with none, or no `users` table yet, it logs "No accounts in the database yet: no dump taken,
    nothing pruned." and does nothing, so an empty database never pushes real dumps out; a database that cannot be
    reached is a failed run, not an empty one. Otherwise `pg_dump -Fc` writes `expenses-<YYYYMMDD-HHMMSS UTC>.dump`
    (as `<name>.<container hostname>.partial`, so two containers never write the same file, then renamed; mode
    0600; a failed rename removes the unfinished file and is a failed run) and all but the newest `BACKUP_KEEP`
    (Compose variable, default 10; `0` keeps all) files matching `expenses-*.dump` are deleted, by name; the dump
    this run has just written always counts as one of the newest, so a clock that is behind (a board without a
    battery-backed clock, before NTP) never prunes the dump it has just taken. Pruning never
    decides the result: a file that cannot be removed logs "Warning: could not remove old backup …" and the run
    is still a written dump. Other files in the folder (the upgrade script's `before-postgres-*.dump`, a dump
    made by hand under another name) are never pruned. `pg_dump` runs in the background of the script, so SIGTERM
    / SIGINT ends it at once and removes that run's unfinished file. `backups/` is gitignored and dockerignored;
    another folder inside a clone is not, so with `docker-compose.yml` `BACKUP_DIR` stays at `./backups` or
    points outside the clone.
  - `backup`: `profiles: ["backup"]` so `up` never starts it, `restart: "no"`, **no** `BACKUP_INTERVAL_HOURS` in its
    environment: `docker compose run --rm backup` is one run and exits (0 after a dump or with no accounts, 1 after a
    failure, a stop, or a `BACKUP_KEEP` that is not a whole number, which is refused before dumping).
  - `backup-scheduled`: `profiles: ["backup-scheduled"]`, `restart: unless-stopped`, `BACKUP_INTERVAL_HOURS:
    ${BACKUP_INTERVAL_HOURS:-24}` (an empty variable is 24, so this service never takes the one-run branch). It never
    exits by itself, because the restart policy would turn an exit into an endless restart: an interval that is not
    a whole number 1–999 becomes 24 and a `BACKUP_KEEP` that is not a whole number becomes "prune nothing", each
    with a warning line at start. At start it sleeps until the newest `expenses-*.dump` is as old as the interval
    (no dump, or one dated in the future: at once), so a restart takes no extra dump. Then it loops: wait for
    `pg_isready` (up to 60 tries, 2 s apart, because after a reboot Docker starts it alongside the database), one
    run, then sleep: the interval after a dump, 1 hour with no accounts, 10 minutes after a failure, and the
    interval after the 6th failure in a row (the count starts again). Every sleep is logged ("Next backup in 24 h,
    at 2026-12-03 15:14 UTC."). SIGTERM ends it at once (`exit 0`), in a sleep, the wait or a dump. Turned on with
    `COMPOSE_PROFILES=backup-scheduled` in `.env`, after which every `docker compose up -d` starts it; turned off by
    removing the line and `docker compose rm -sf backup-scheduled` (an `up` does not stop a container whose profile
    went away). `BACKUP_DIR` must start with `/` or `./`: Compose reads a bare name as a named volume.
- **Postgres major upgrade** (`deploy/pg-major-upgrade.sh [-C dir] [--yes] <new-major>`, bash): run where the Compose
  file is (`compose.yaml` or `docker-compose.yml`; refuses with `COMPOSE_FILE` set). Refuses when the Compose file has no `backup`
  service, `db` is not running, the target is not newer than the server's major, the data is not on a named volume, the target volume
  `<project>_pg-data-<major>` already exists, or an override file exists that it did not write; asks for the word
  `upgrade` unless `--yes`. Then, with the recovery armed (an `EXIT` trap behind an `armed` flag, not an `ERR` trap:
  under `set -e` a failure inside a function or a subshell exits without running an `ERR` trap, and the `EXIT` trap
  runs once however the script ends, an interrupt included): stops the app, and a running
  `backup-scheduled` container (found by its Compose labels, so that it cannot dump a half-restored database; one
  that has gone meanwhile is fine, one still running afterwards is a failure); dumps to `before-postgres-<major>-<time>.dump` in the
  backup folder (`BACKUP_DIR`, default `./backups`): `docker compose exec -T db pg_dump` piped into a one-off
  `docker compose run --rm --no-deps -T backup` container that writes `<name>.partial` (umask 077), then a second one
  that checks it is not empty, runs `pg_restore --list` on it and renames it, so the file is written by root in the
  container like the backups and an operator without `sudo` (in the `docker` group) can run the script; records the row count of every `public` table; writes the Compose override
  (`compose.override.yaml` / `docker-compose.override.yml`, first line `# Written by deploy/pg-major-upgrade.sh`)
  with `db`, `backup` and (when the Compose file defines it) `backup-scheduled` on `postgres:<major>-alpine`,
  `PGDATA=/var/lib/postgresql/data` (the 18+ images default
  elsewhere) and `db` on the new volume `pg-data-<major>`; `docker compose up -d --wait db`; `pg_restore
  --exit-on-error` in `db`, fed by a `backup` container that reads the dump; compares the row counts and the server major; `docker compose up -d` (with `--profile
  backup-scheduled` when that container was running). The override's literal image wins over `POSTGRES_VERSION`,
  and the script says so at the end when the variable is set. Any failure from the stopping of the app on moves
  the override aside (`.failed-<time>`, restoring a previous one), starts the old setup again and exits non-zero; if
  that start fails too, the script says so instead of claiming the old database is running. The
  old volume is never modified or removed; the script prints the `docker volume rm` to run later.
- **Home-screen install.** `src/app/manifest.ts` is served at `/manifest.webmanifest` (a static route, built once)
  and linked from every page by Next.js: `name` / `short_name` "Expenses", `id`, `start_url` and `scope` `/`,
  `display: standalone`, `background_color` `#f4efe7` (Sand `--background`), `theme_color` `#fffcf7` (Sand
  `--surface`), icons `/icons/icon-192.png` and `/icons/icon-512.png` (`purpose: any`) and
  `/icons/maskable-512.png` (`purpose: maskable`). The root layout (`src/app/layout.tsx`) adds `icons.apple`
  (`/apple-touch-icon.png`, 180×180) and `appleWebApp` (`capable`, title "Expenses", `statusBarStyle: "default"`,
  which emits `mobile-web-app-capable`, `apple-mobile-web-app-title` and `apple-mobile-web-app-status-bar-style`);
  its `viewport.themeColor` gives the Sand / Graphite `--surface` per `prefers-color-scheme`, and there is no
  `viewport-fit=cover` (safe-area insets stay zero; see DECISIONS). The PNGs are committed in `public/`, rendered from
  the brand mark by `node scripts/generate-icons.mjs` (Playwright's Chromium): "any" icons are the rounded accent
  tile, maskable and apple-touch are full-bleed and opaque. They are plain static files, so the image needs no image
  library; `public/` is copied into `.next/standalone/public` by the Dockerfile. All of them are public:
  `src/proxy.ts` only acts on POSTs and the `(app)` layout does not cover them. **No service worker and no offline
  mode.** `tests/web-app-manifest.test.ts` checks the manifest against `globals.css` and the files' sizes.
- **Dependency updates.** `.github/dependabot.yml`: monthly. npm with a 7-day cooldown and two groups, `next-react`
  (`next`, `eslint-config-next`, `react`, `react-dom`, `@types/react`, `@types/react-dom`, every update type;
  listed first because a dependency joins the first group it matches) and `minor-and-patch` (everything else; other
  majors are one PR each); `@types/node` majors are ignored. `github-actions` in one group (`actions`). `docker` for
  the Dockerfile's base stage.
- `.dockerignore` keeps `node_modules`, `.next`, `data`, `backups`, `.env*`, `.git`, `.github`, `deploy` out of the build context.
- **Prebuilt image.** `.github/workflows/docker-image.yml`: job `test` (Node 26: `npm ci`, typecheck, lint,
  `npm test`), then job `image` builds `linux/amd64,linux/arm64` with Buildx (QEMU for arm64, GHA layer cache) and
  pushes `ghcr.io/<owner>/<repo>` with `GITHUB_TOKEN`. Tags: `latest` + `main` + `sha-<short>` on pushes to `main`;
  `X.Y.Z`, `X.Y`, `X` on a `vX.Y.Z` tag; pull requests build without pushing. Pushed images carry BuildKit
  attestations (`sbom: true`, `provenance: mode=max`; off on pull requests) and are signed keyless with cosign
  (`id-token: write`, `cosign sign --yes ghcr.io/<repo>@<digest>`). The workflow passes actionlint.
- **Image contents.** The build stage removes `sharp`, `@img/*` (libvips), `detect-libc` and `semver` from
  `.next/standalone/node_modules`: Next's own server trace pulls them in for the image optimiser, which is off
  (`images.unoptimized`), and `outputFileTracingExcludes` does not apply to that trace. Operator scripts
  (`reset-password.mjs`) are copied into `.next/standalone/scripts` in the build stage, so the runner stage's single
  `COPY` of the standalone output brings them; they may import only what that output ships (e.g. `pg`).
- **Releases.** `make release VERSION=X.Y.Z [DRY_RUN=1] [PUSH=1]` → `node scripts/release.mjs X.Y.Z [--dry-run]
  [--push]`. Refuses unless: `X.Y.Z` (no pre-release), newer than the newest `vX.Y.Z` tag and not an existing tag;
  on `main`; `git status --porcelain` empty; after `git fetch --tags origin main`, `HEAD` equals `origin/main`;
  `typecheck`, `lint` and `test` pass. Then: `CHANGELOG.md`'s `## Unreleased` body becomes `## X.Y.Z (YYYY-MM-DD)`
  (when empty, the non-merge commit subjects since the last tag, minus earlier `Release v…` commits) under a new
  empty `## Unreleased`; `npm version X.Y.Z --no-git-tag-version` (package.json and the lock file); commit
  `Release vX.Y.Z`; annotated tag `vX.Y.Z` with the entry as message. `--push` runs `git push --atomic origin main
  refs/tags/vX.Y.Z`; without it nothing leaves the machine and the script prints the push and undo commands.
  `--dry-run` does every check and prints the entry, changing nothing; it excludes `--push`.
- `deploy/compose.yaml`: the download-and-run file for the prebuilt image (no `build:`). Project `name:
  expenses-tracker` so its volume is the same as the source `docker-compose.yml` in a clone named
  `expenses-tracker`. Image `${EXPENSES_TRACKER_IMAGE:-ghcr.io/xalert/expenses-tracker}:${EXPENSES_TRACKER_VERSION:-latest}`,
  host port `EXPENSES_TRACKER_PORT` (3000; the value goes in front of `:3000`, so `127.0.0.1:3000` binds loopback
  only), and `COOKIE_SECURE` / `TRUST_PROXY` / `ALLOW_REGISTRATION` / `EXCHANGE_RATES` taken
  from the environment or a `.env` file with the app's defaults. A deployment where nothing moves by itself is this
  file from a release tag plus a `.env` naming `EXPENSES_TRACKER_VERSION` and `POSTGRES_VERSION` exactly
  (`docs/SELF-HOSTING.md` → "Pinning every version").
- The README has the three-line prebuilt-image quick start; the build-from-source alternative and the
  env var tables are in `docs/SELF-HOSTING.md` → Settings. `docs/SELF-HOSTING.md` also documents running behind a
  reverse proxy (HTTPS, forwarded headers), where the data lives, backup/restore with `pg_dump` / `pg_restore`,
  upgrading (and Postgres major upgrades) and how an old SQLite instance's data can be carried over (JSON backups).

## UI direction

Reference mock-ups: the Design canvas https://claude.ai/artifact/HYiCKKzqCayiQHUjZQc3gP, page "Chosen: Sand +
Graphite" (every screen in both themes; each artboard's script holds the exact colours). The canvas is private to
the owner; this section is the contract, the canvas is the picture. Where they disagree, this section wins.

**Character.** Calm, warm and roomy: a top menu instead of a sidebar, large confident numbers, few borders, rounded
cards on a tinted page background, one accent colour. Charts are part of the page, not decoration: per-day bars
plus a running total appear on Overview, Transactions (as a strip) and wallet pages. Lists are grouped by day and
edited in place. Light and dark follow `prefers-color-scheme`. Fully usable at 375px wide.

**Type.** Plus Jakarta Sans (weights 400–800) via `next/font/google` in `src/app/layout.tsx`, exposed as
`--font-sans`; it is downloaded at build time and served by the app, so the browser never contacts Google. Amounts
use `tabular-nums`. As built: the variable font (one file per subset covers 200–800), subsets `latin` +
`latin-ext`, `display: swap`, CSS variable `--font-jakarta` on `<html>`, which `--font-sans` in `@theme` puts first
in its fallback stack; the `.woff2` files land in `.next/static/media` and the CSS has no Google URL. Scale: page title 28px/800; big numbers 40–44px/800 (−0.03em); card numbers 26–28px/800; card
titles 13px/600 muted; body 14px; small 12–13px. The text in a field is 14px with a mouse and 16px on a touch screen
(`fieldText` in `components/ui/input.tsx`): Safari on an iPhone zooms the page in on a focused field with smaller text and
leaves it zoomed.

**Theme tokens** (`src/app/globals.css`; the existing token names stay, so components keep using `bg-surface`,
`text-muted-foreground` etc.; new tokens are added with matching `@theme inline` entries):

| Token | Sand (light) | Graphite (dark) | Use |
|---|---|---|---|
| `--background` | `#F4EFE7` | `#141518` | page |
| `--surface` | `#FFFCF7` | `#1D1E22` | cards, top bar, dialogs |
| `--surface-muted` | `#EFE7DB` | `#25272C` | row dividers, chips, segmented-control track |
| `--surface-raised` *(new)* | `#EFE4D6` | `#2A2C31` | active menu pill, currency pills |
| `--surface-open` *(new)* | `#FBF4EA` | `#24262B` | a row expanded for editing |
| `--field` *(new)* | `#FFFFFF` | `#141518` | input backgrounds |
| `--border` | `#E5DACB` | `#2E3036` | card and input borders |
| `--border-strong` | `#CDBFAE` | `#4E515A` | dashed "add" rows, previous-month line, bars of days without focus |
| `--foreground` | `#2B241F` | `#EDEDEF` | text, expense amounts, running-total line |
| `--muted-foreground` | `#6E6257` | `#A3A5AC` | secondary text |
| `--accent` | `#BC522C` | `#FF7A59` | primary buttons, Add, chart bars, focus ring, selected pill border |
| `--accent-hover` | `#A8461F` | `#FF9B80` | hover; also link text (`--link`, `text-accent-hover`: 5.15:1 on Sand) |
| `--accent-foreground` | `#FFFFFF` | `#141518` | text on accent |
| `--accent-soft` | `#F6E1D6` | `#3A2620` | selected pill fill |
| `--accent-soft-foreground` *(new)* | `#8E3A1B` | `#FFB8A3` | selected pill text |
| `--income` / `--income-soft` | `#2F7A55` / `#EDF4EE` | `#6CD49A` / `#1B2A22` | income amounts, money-in bars, success banners |
| `--expense` / `--expense-soft` | `#B5452A` / `#F7E3DA` | `#FF9B80` / `#3A2620` | negative balances, the expense dot is `--expense-dot` |
| `--expense-dot` *(new)* | `#D9824F` | `#FF9B80` | the small dot before an expense row |
| `--transfer` / `--transfer-soft` | `#6E6257` / `#EFE7DB` | `#A3A5AC` / `#25272C` | transfer amounts |
| `--danger` / `--danger-soft` | `#A83F26` / `#F7E3DA` | `#FF9B80` / `#3A2620` | delete/remove text buttons, errors |
| `--chart-future` *(new)* | `#EFE7DB` | `#25272C` | bars for days after today |
| `--chart-ramp-1…5` *(new)* | `#BC522C #D9824F #E8B48C #CDBFAE #8C7E70` | `#FF7A59 #D9694E #A85643 #7A4639 #4E515A` | category shares, largest first; the 6th and later categories reuse 5 |
| `--scrim` *(new)* | `rgba(43,36,31,.45)` | `rgba(0,0,0,.6)` | behind dialogs |
| `--ring` | = `--accent` | = `--accent` | focus outline |

**Shapes and spacing.** Cards: radius 18–20px, 1px `--border`, 20–28px padding, no shadow. Lists inside cards: rows
14px × 18px, separated by 1px `--surface-muted` lines. Buttons and chips: fully rounded pills; primary = accent fill,
secondary = transparent with a `--border` outline, destructive = `--danger` text on no fill. Inputs: radius 10–12px,
44–48px tall, `--field` background, accent border when focused or in an open edit form. Dialogs: radius 24px, large
soft shadow. Floating Add: accent pill with shadow. Touch targets ≥ 44px on phones.

**Icons and browser surfaces.** Chevrons are drawn (`ChevronIcon` in `components/ui/picker-icons.tsx`,
`aria-hidden`; `left`, `right`, and `down` for a dropdown or a fold), never the "‹" / "›" characters: where this spec writes ‹ or › next to a label ("‹ October 2026",
"Dec ›", "Show its N entries ›", a `<details>` marker), the control shows the icon and its text and accessible name
are the label alone. "No colour" in `ColorChoice` is a drawn slashed circle. Selected text uses `--accent-soft` /
`--accent-soft-foreground` (6.0:1 on Sand, 8.5:1 on Graphite); native checkboxes, radios and the text caret take
`--accent` (`accent-color`, `caret-color` on `body`). A page description (`PageHeader`) wraps at 75ch.

**Amounts.** Always formatted with their currency (`formatMoney`), right-aligned in lists, `tabular-nums`. Income
`+€…` in `--income`; expenses `−€…` in the text colour (the dot carries the kind); transfers muted. Negative balances
in `--expense`.

**Charts** are hand-built (CSS grid bars + an inline SVG line with `preserveAspectRatio="none"` and
`vector-effect: non-scaling-stroke`); no chart library. Each chart has a text alternative (an `aria-label` summary
and, where it carries data the page does not repeat, a visually hidden table).

**Accessibility** as before: real `<label>`s, visible focus rings (`--ring`), errors tied to fields, pending state on
buttons while an action runs, `aria-expanded` on rows that open, `aria-current` in the menu, radio groups for pill
pickers. Every text/background pair in the table meets 4.5:1 (checked; the lowest are white on the Sand accent at 4.8:1 and
income on income-soft at 4.65:1); the ramp and chart colours are decorative and never carry text.

### Redesign build order

Each step leaves the app working and passes `npm run typecheck`, `npm run lint` and `npm test`; each is checked on the
demo database (`npm run dev:demo`) at 375px and desktop width, in both colour schemes.

1. **Foundation** — tokens and font; the top bar, account menu, floating Add button and the N shortcut; remove the
   sidebar and bottom tab bar; `Dialog` + the `@modal` slot with the three intercepted routes; `Segmented`,
   `PillPicker`. Update the CLAUDE.md gotcha about the full mobile bottom bar, and anything in README.md that
   describes the old shell.
2. **Data** — `server/insights.ts`, `listDayTotals`, the `month` filter, `listCategoriesWithUsage` options,
   `getWalletMonth`, with service tests (single currency, several currencies, archived wallets, transfers, month
   boundaries, a 31-day month against a 30-day one, an empty month).
3. **Overview** — chart card, insight cards, wallets + latest.
4. **Transactions** — chips, day strip, day groups with totals, in-place editing (+ the inline actions).
5. **Wallets** — list, wallet page with its month chart and "balance after" days, the wallet dialog.
6. **Add entry** — the dialog form (pills, date pills, keep-open), still working as a full page.
7. **Categories** — split bar, lists with month figures, in-place rename / remove.
8. **Import & export, sign in, register** — restyle to the new layout; no behaviour change.
