# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Self-hosted, multi-user expenses tracker: wallets in different currencies, expenses / income with user-defined
categories, transfers between wallets, a dashboard, and import/export. One Next.js app backed by PostgreSQL,
shipped as a Docker image (run with a Postgres container by the Compose files).

## Documents to read before changing behaviour

- `docs/SPEC.md` — the build contract: domain rules, data model, every service signature, the Server Action
  pattern, screens, import/export formats, deployment. **When you change a rule, signature, route or format,
  update the spec in the same change.**
- `docs/DECISIONS.md` — why things are the way they are, the known gaps, and the "Next steps" to-do list. **When
  you make a product or design decision, or leave something unfinished or unverified, add it there**; tick or
  remove a next step when it is done.
- `PRODUCT.md` — the short product record (written by `/impeccable init`): who uses the app, the two jobs they do
  in it (import then review; looking back), desktop first, and what it will not become. Read it before design work;
  the look itself is in SPEC's "UI direction".
- `AGENTS.md` — written by `next dev`. This is Next.js 16: APIs differ from older versions (`params` and
  `searchParams` are Promises, etc.). Check `node_modules/next/dist/docs/` before relying on memory.
- `README.md` — a landing page, kept short: what the app is, the Compose quick start, a pointer to
  `docs/SELF-HOSTING.md`, the everyday `make` shortcuts (each its own one-line `bash` block, explanation above), and one link per other doc. No other dev
  commands or long-form material; those go in a `docs/` file.
- `docs/DEVELOPMENT.md` — working from a clone: run it (demo login, reset), debugging, the script table, the code
  layout. Each command there is its own one-line `bash` block with the explanation above it.
- `docs/SELF-HOSTING.md` — long-form operations: settings, reverse proxy and `COOKIE_SECURE`, closing registration,
  where the data lives (the Postgres volume), `pg_dump` / `pg_restore` backup and restore, upgrading (and Postgres
  major upgrades), moving from the old SQLite versions via JSON backups, the standalone build without Docker.
- `docs/IMPORTING.md` — the user guide to import and export (linked from /data). Keep it in line with SPEC's
  "Import / export" when an import rule changes.
- `CHANGELOG.md` — `## Unreleased` collects user-visible changes; `make release` turns it into a version section.
- `docs/audits/` — dated review reports (first: `2026-12-09-project-sweep.md`). A report is a record of what was found
  on its date, not a living document: do not edit one to match later code. The tests in `tests/audit/` are the proofs
  of its findings, one `it` per finding named by its ID (`CORE-1`, `TIME-4`, …); keep the ID when changing one.
- `docs/STATEMENT-IMPORTER.md` — the claude.ai Artifact in `tools/statement-importer/` that turns bank statements
  into this app's CSV (prompts, memory, harness). Not part of the Next.js app; eslint ignores `tools/**`, and
  `tests/statement-importer-csv.test.ts` keeps its CSV writer in line with `src/lib/csv.ts`.

## Commands

```bash
npm run db:up                                 # development Postgres in Docker (compose.dev.yaml, 127.0.0.1:5433), waits until healthy
npm run db:down                               # stop it (data stays in the expenses-dev-pg volume)
npm run dev                                   # dev server on :3000 on database `expenses` (the owner's REAL data — see below); needs db:up
npm run dev:demo                              # seed database `expenses_demo` if needed, then the dev server on it
npm run demo:reset                            # expenses_demo back to the fresh demo state, no prompt
npm run db:seed                               # idempotent demo user + data; prints the demo login
npm run db:reset -- --demo | --clean          # REAL DB: wipe every row, then demo data / empty (asks; see below)
npm run typecheck                             # tsc --noEmit
npm run lint                                  # eslint
npm test                                      # vitest run (whole suite, a few seconds; PGlite, no Docker or Postgres needed)
npm run test:e2e                              # Playwright browser tests: own Postgres (5434, tmpfs), build, run, teardown (docs/DEVELOPMENT.md)
npx vitest run tests/money.test.ts            # one file
npx vitest run tests/money.test.ts -t "JPY"   # tests whose name matches
npm run build                                 # production build → .next/standalone (forces NODE_ENV=production)
npm run db:generate                           # after editing src/db/schema.ts: new migration in drizzle/
docker compose up -d --build                  # the real deployment artefact
npx tsx --conditions=react-server script.ts   # run a one-off script that imports src/server/* (needed for `server-only`)
```

The `Makefile` wraps these (`make` lists the targets; `make check`, `make test FILE=… NAME=…`, `make demo` (alias `make dev`)
on the demo database, `make reset-password ID=…` on the demo database). `make personal` (alias `make dev-real`) and `make psql DB=expenses` reach
the real data: never run them from an agent. `make release VERSION=x.y.z` (`scripts/release.mjs`) cuts a release —
bump, CHANGELOG, commit, tag — and pushes only with `PUSH=1`; never run it without the owner asking.

The database is migrated on first request. `dev:demo` and `demo:reset` run each step through
`scripts/with-demo-db.mjs`, which sets `DATABASE_URL=postgres://expenses:expenses@localhost:5433/expenses_demo` (an
inherited `DATABASE_URL` is replaced; a `DEMO_DATABASE_URL` naming any other database is refused), so they never reach
`expenses`.

`build` and `start` go through `scripts/next-production.mjs`, which forces `NODE_ENV=production` (a globally exported
`NODE_ENV=development` breaks `next build`) and works in Windows `cmd` too. A production build is best validated with `docker build .`, which runs it on Linux.

## Architecture

**Request flow.** There is no REST layer. Pages are Server Components that call the service layer directly;
mutations are Server Actions. The only route handlers are `GET /api/health` and the three `GET /api/export/*`
downloads — route handlers are not covered by the `(app)` layout, so they check the session themselves.
`src/proxy.ts` (Next 16's middleware) does only two things: it explains a reverse proxy that drops `Host` (the
Server Action origin check, `src/lib/origin-check.ts`) and answers an over-limit post with the app's message (an
import upload to `/data` over 65 MB; any other action or form post over 1 MB, since the raised body limit is global).
It is not an auth layer.

```
page.tsx (Server Component) ──────────────► src/server/*.ts ──► Drizzle ──► PostgreSQL
form (client) ─► actions.ts (Server Action) ─► zod ─► src/server/*.ts
                   └─ ServiceError → FormState { message, fieldErrors, values } → useActionState
```

**Service layer (`src/server/`).** All domain rules live here, not in actions or components. Every function
takes `userId` first and scopes every query by it; another user's row behaves exactly like a missing one.
Services are async (every function returns a Promise; callers `await` them and `await getDb()`) and throw `ServiceError` (`code` + user-presentable `message` +
optional `field`). Actions follow one pattern — `requireUser()`, parse with zod, call the service, map errors
with `serviceErrorState`, then `revalidatePath` / `redirect` outside the `try` — see
`src/app/(auth)/register/actions.ts` and `src/lib/form.ts`. Form inputs are named after the service's field
names so errors land on the right control.

**Money.** Integer minor units everywhere (`amountMinor`), never floats; decimals come from the currency
(`currencyDecimals`: JPY 0, EUR 2, KWD 3). Stored as `bigint` (`mode: "number"`). Stored amounts are positive and the transaction kind gives the sign.
User input goes through `parseAmount(value, currency)` with the currency of the wallet looked up server-side.
Currency conversion exists only in the "All in <currency>" views of the Overview, the /transactions day strip,
/categories and /reports, and in budget progress, which is measured in the budget's own currency (`src/lib/fx.ts`,
provider rates stored in `exchange_rates` by `src/server/exchange-rates.ts`, manual rates from `/rates` in
`src/server/manual-rates.ts`, the `convert` option of the month services, `getYearReport` and `getMonthBudgets`);
wallet pages and every other total stay per currency, and nothing converted is stored.

**Transfers** are one `transfers` row plus two `transactions` legs (`transfer_out`, `transfer_in`) written in
one DB transaction; legs are only edited or deleted through the transfer. Cross-currency transfers store both
amounts. A check constraint ties `kind`, `categoryId` and `transferId` together.

**Database (`src/db/index.ts`).** PostgreSQL through `pg` (a `Pool`) and Drizzle; SQLite support is gone.
`getDb()` is a memoized *promise* on `globalThis`: it connects to `DATABASE_URL` (required in production; in
development it defaults to `DEFAULT_DEV_DATABASE_URL`, `postgres://expenses:expenses@localhost:5433/expenses`),
applies the migrations in `drizzle/` once (logging a warning that lists pending ones on an existing database), then resolves; a failed attempt clears it so the next call retries. DDL is
transactional and foreign keys are always on; there is no pre-migration copy. Timestamps are `timestamptz`, calendar
dates stay `text`. Inside `await db.transaction(async (tx) => …)` await every statement and use only `tx`; the callback may run again when it
lost to an overlapping request (`retryOverlaps`), so it does database work only and keeps no state outside itself.
`createDatabase(url)` is for scripts, `createTestDatabase()` (PGlite) for tests. Migrations must ship with the build
(`outputFileTracingIncludes` in `next.config.ts`, and an explicit copy in the Dockerfile). Never edit an existing
migration that has shipped; generate a new one and read it by hand if it rewrites data. `drizzle-kit generate`
prompts (rename vs create) need a TTY.

**Auth (`src/lib/auth.ts`).** User ID (or email) + password (scrypt), DB-backed sessions, sha256 of the cookie
token stored. Email, first name and surname are optional; show people by `user.displayName` (rules in
`src/lib/user-id.ts`), never by assembling names yourself.
`requireUser()` is called in the `(app)` layout **and** in every Server Action. `COOKIE_SECURE` and
`ALLOW_REGISTRATION` are read through `src/lib/config.ts`. Sign-in and the current-password checks on `/account` go
through the in-memory limiter in `src/lib/rate-limit.ts` (per process). There is no email: a forgotten password is
reset by the administrator with `scripts/reset-password.mjs` (plain ESM shipped in the image; it must hash exactly
like `src/lib/password.ts`, which `tests/reset-password.test.ts` checks).

**Import pipeline (`src/server/import.ts` + `src/server/import-formats/`).** Each format is a module with
`detect` + `parse` that produces the same parsed form (plus an optional `finalize` that runs once on the merged
selection — Spendee pairs transfer rows that live in different files there); `FORMATS` in `import.ts` lists them in detection order
(the native CSV accepts anything, so it stays last). Planning, duplicate skipping, preview and the
all-or-nothing write are shared and format-agnostic. Adding a provider means one module plus one entry in that
list — do not loosen the native CSV rules to fit a provider. A selection of several files is one import (parsed per file, then merged). `previewImport` and `runImport`
share one path, and
`runImport` re-validates inside the transaction it writes in.

**Deployment.** `output: "standalone"`; the Docker image runs `node server.js` as the non-root `node` user and
holds no data. The Compose files (`deploy/compose.yaml`, `docker-compose.yml`) add a `postgres:17-alpine` `db`
service (volume `pg-data`, port not published, `POSTGRES_PASSWORD` default `expenses`) and pass `DATABASE_URL`. All
runtime configuration is environment variables (`.env.example`). The image is pure JavaScript, multi-arch.
`.github/workflows/docker-image.yml` tests and publishes the multi-arch image to `ghcr.io` (`latest` from `main`,
versions from `vX.Y.Z` tags); `deploy/compose.yaml` runs that image without a clone, `docker-compose.yml` builds
from source. Keep the two Compose files' environment blocks — and their identical backup services (`backup`, one
`pg_dump` into `./backups` per `run`; `backup-scheduled`, the same definition through a YAML anchor on a daily loop
with `restart: unless-stopped`, turned on by `COMPOSE_PROFILES`; a test compares them) — in step. Both read
`POSTGRES_VERSION` (the Postgres tag, default `17-alpine`) and `BACKUP_DIR`. `deploy/pg-major-upgrade.sh` moves the
database to a new Postgres major on a new volume. Operator scripts are copied into `.next/standalone/scripts` in
the Dockerfile's build stage and may import only what the standalone output ships (e.g. `pg`).

## Conventions and gotchas

- **"Today" is the account's, not the server's:** `todayInZone(user.timeZone)` (`src/lib/dates.ts`; `CurrentUser`
  carries the zone, and an account without one falls back to the server's date). Pages and actions compute it and
  pass it into services and client components; nothing reads the clock in a service or during a component's render.
  A form that can stay open past midnight goes on to the next day with `useToday` (`src/components/ui/use-today.ts`).
- **A wallet's balance needs a day:** `listWallets` / `getWallet` return a balance only with `{ balanceOn }` (entries
  dated later are in `laterChangeMinor`, shown as "projected"); a page that shows a current balance passes today.
- **Repeating entries have no scheduler:** `getCurrentUser()` (`src/lib/auth.ts`) turns due occurrences into entries
  (`materializeDueRecurring`, `src/server/recurring.ts`) before any page, action or export reads, once per request.
- **Tests** live in `tests/` (not next to the code). One in-memory PGlite per test file; service tests call
  `db = await useFreshDb()` in `beforeEach` (truncates the app tables, installs the DB via `setDb`) and `await
  makeUser(db, email)` from `tests/helpers.ts` (user ID derived from the whole email). Assert failures with
  `await expect(f()).rejects.toThrow(…)`.
  `server-only` is stubbed in `vitest.config.mts`.
- **Cache Components is deliberately off** (`next.config.ts`): every page is per-user and reads the session
  cookie. Don't add `'use cache'`.
- **`cn()` only joins class names; it does not merge Tailwind classes.** To override a class coming from a
  shared component, use Tailwind's important suffix (`px-0!`).
- **Forms after a failed Server Action:** React resets uncontrolled forms, and a `<select>` ignores a changed
  `defaultValue`. Echo the submitted `values` back and either `key` the select on its value or `key` the whole
  form on the action result (both approaches are in the codebase). The entry form and the rename and
  budget forms of rows cancel the reset instead (`onReset`), so that what is typed while a save runs stays.
- **An answer can come when its form is gone** (row, menu or dialog closed, page left), or never. Forms of the signed-in app
  use `useActionDone(action, ["The wallet “X”", "changed"])` instead of `useActionState`: a late refusal is said under the row
  or over the page (`sayOnPage`), and no answer is a message on the form. Place the focus only when `focusIsFree` (SPEC,
  "Answers that come late, or not at all").
- **A dev page that renders but whose buttons do nothing** was opened under a hostname Next.js does not allow
  for dev scripts (it logs "Blocked cross-origin request to Next.js dev resource"). `next.config.ts` allows
  `localhost`, this machine's own LAN addresses and `ALLOWED_DEV_ORIGINS`. Plain `<form action>` pages still
  work without scripts, which hides the problem until a client-only component (the import panel) is used.
- **Theme tokens** (`bg-surface`, `text-muted-foreground`, `text-income`, `text-expense`, `text-transfer`, …)
  are defined in `src/app/globals.css` for light and dark; use them instead of raw colours.
- **Navigation is one top menu** (no sidebar, no bottom bar). A new top-level destination is one more entry in
  `NAV_ITEMS` (`src/components/shell/nav.tsx`); below `sm` the menu is a sideways-scrolling row of pills, so it
  never runs out of room. The floating Add button (`AddButton`) and the **N** shortcut open `/transactions/new`; a
  page that needs another target renders its own `<AddButton href=…>` and the shell's default steps aside.
- **The dialog route** `/transactions/new` exists twice: the full page and an intercepted copy in
  `src/app/(app)/@modal/(.)transactions/new` rendering the same body component (`new-entry.tsx` next to the page)
  inside `Dialog`. Change the body, not one of the copies. Do not intercept another route that the Add dialog (N)
  can open over: a refresh behind the dialog then brings that page back as its own dialog and the Add dialog loses
  what was typed (why the wallet forms are plain pages; SPEC "Dialogs").
  Every other `(app)` page needs a null `page.tsx` at the same path under `@modal/` (a parallel slot keeps stale
  content on soft navigation; a catch-all breaks the `(auth)` pages); `tests/shell.test.tsx` enforces it. The entry
  form in the dialog posts a hidden `mode=dialog`; the entry create actions then return `{ ok: true }` (after
  `revalidatePath("/", "layout")`) instead of redirecting, and the form closes itself with `router.back()` +
  `router.refresh()`. Without that field the same actions redirect, which is what the full pages rely on.
- **`returnTo` query parameters** must go through `safeReturnTo` (`src/lib/return-to.ts`), the open-redirect guard.
- **Revalidation:** category and import changes affect every signed-in page, so those actions call
  `revalidatePath("/", "layout")`.
- **No real user data in the repo.** Import tests use synthetic fixtures; `data/` and `.env*` are gitignored.
- **The `expenses` database on the development Postgres is the developer's real data. Never run a database script
  (`db:seed`, `db:reset`, one-off `tsx` scripts) or a dev server against it from an agent.** Use `expenses_demo`
  (what `dev:demo` / `demo:reset` do) or a throwaway database, with `DATABASE_URL=<url>` inline on the
  same command every time (`DATABASE_URL=postgres://expenses:expenses@localhost:5433/expenses_demo npm run db:reset
  -- --demo --yes`), never via `export` or earlier in a `&&` chain: a failed step before it silently leaves the
  default database as the target. `db:reset --yes` refuses the default database (database `expenses` on port 5433 on any host,
  however spelled; a URL it cannot read; or an unset `DATABASE_URL`; `mayBeDefaultDevDatabase` in `scripts/reset-password.mjs`) for
  this reason. There is no file to copy before a reset: take a `pg_dump` or the JSON
  export first.
