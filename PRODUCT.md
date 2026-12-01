# Product

<!-- impeccable:product-schema 1 -->

Captured 2026-11-26 from the repository and two rounds of answers from the owner. A line marked *(repo)* is
documented in `docs/` but was not put to the owner in that interview. `docs/SPEC.md` stays the build contract and
`docs/DECISIONS.md` the reasons; this file is the short product record that design work reads first.

## Platform

web

## Users

The owner and the members of their household, on one self-hosted instance. Each person has their own account, their
own wallets and their own categories; nothing is shared between accounts. Everyone does the same job, so there is
no "viewer" role: each person imports their own statements, reviews and recategorises the entries, and reads their
own Overview and Reports.

Only the owner built the app. The others meet it as a finished tool, so a screen has to explain itself without the
spec.

Strangers who install the public image from the README are not an audience that design decisions serve today.

## Product Purpose

Record income, expenses and transfers across wallets in different currencies, file them under categories each
person manages, and show where the money went.

Two activities make up nearly all real use:

- **Import, then review.** Most entries arrive from bank statements and Spendee exports. The work is checking what
  came in, fixing categories and catching duplicates, usually across many rows at once.
- **Looking back.** Reading the Overview, Reports and budgets to see where the money went and decide what to change.

Typing in a single entry by hand happens, but it is the exception.

Success: after an import, a person trusts that the month is complete and correctly filed, and can answer "where did
it go?" without leaving the app.

## Positioning

Four things are true together, and each was confirmed by the owner:

- **My data, my server.** Self-hosted; no third party holds the financial data; a full export is always available.
- **Real multi-currency.** A wallet has one currency, totals stay per currency, a cross-currency transfer stores both
  amounts, and conversion is only ever a labelled view ("All in EUR"). Nothing converted is stored.
- **No subscription, no lock-in.** Import and export are first-class features, with documented formats.
- **Shaped to how the household works.** It does not need to suit everyone, attract sign-ups or explain itself to a
  market.

## Operating Context

- **Desktop mostly.** A laptop or monitor is the main scene for both importing and looking back. The phone is for an
  occasional glance or a one-off entry: it has to work, and the app can be installed to a home screen, but layouts
  are tuned for desktop first.
- **Sessions, not moments.** People sit down with a statement file or a question about the month. Nobody is adding an
  entry at a till.
- **Files come in from outside:** bank statements (through the companion Statement Importer page on claude.ai, which
  turns CSV, text, PDF or a photo into this app's CSV), Spendee exports, the app's own CSV and JSON backup.
- **Running it** is the owner's job: Docker Compose with Postgres, `pg_dump` backups, upgrades by pulling a new
  image. There is no email, so a forgotten password is reset by the owner with a script.
- The instance is not reachable from the internet today.

## Capabilities and Constraints

Built and in the menu: Overview, Transactions, Wallets, Categories, Reports, Import & export. Also built: budgets,
tags, repeating entries, wallet groups, manual and provider exchange rates, account settings (including the time
zone that defines "today").

Product rules that every screen must respect:

- Money is integer minor units in the wallet's currency. Amounts are stored positive; the kind (expense, income,
  transfer out, transfer in) gives the sign.
- A transfer is one thing with two legs. The legs are only edited or deleted through the transfer.
- An entry has exactly one category.
- Another user's data behaves exactly like data that does not exist.
- An import is all-or-nothing, shows a preview first, and skips duplicates.
- "Today" is the account's day, from its time zone, not the server's.

Decided by the owner and not to be designed for:

- Wallets shared between accounts.
- Security hardening for a public instance (headers, a second sign-in factor), while the app stays personal.

Considered and waiting for an owner decision: splitting one entry across categories, receipt attachments, category
icons, an administrator page.

Open: the owner was asked whether the following interface rules are binding and did not answer. They describe how
the app is built today *(repo)*; treat them as current practice, and ask before breaking one.

- No UI or chart libraries: pickers, popovers, dialogs and charts are hand-built.
- Core flows keep a path that works without JavaScript.
- One language, English, with en-GB dates ("5 Nov 2026") and weeks that start on Monday. No locale setting.
- WCAG AA contrast in both themes, visible focus, keyboard-operable pickers, text alternatives for charts, 44px touch
  targets on phones, and a layout that is fully usable at 375px.

## Brand Commitments

- The name is "Expenses Tracker". There is no logo or wordmark beyond the app icon.
- The owner chose the current look on 2026-11-08 after rejecting about fifteen alternatives. It is recorded in
  `docs/SPEC.md`, "UI direction"; that section is the authority for it, not this file.
- Terms the app uses and should keep using: wallet, entry, expense, income, transfer, category, tag, budget,
  repeating entry, wallet group, Overview.

## Evidence on Hand

- Demo data: `make demo` runs the app on the `expenses_demo` database (sign in as `demo` / `demo-password`). Use it
  for every screenshot and review.
- Synthetic import fixtures in `tests/`, and the browser suite in `e2e/` (Chromium, Firefox, WebKit).
- The reference mock-ups on the owner's private design canvas, linked from `docs/SPEC.md`, "UI direction".
- `docs/IMPORTING.md`, the user guide to import and export, linked from the Import & export page.

Absent, and not to be invented: real financial data (none is in the repo, and the `expenses` database must never be
used for design work), testimonials, user counts, customers, pricing, comparisons with named competitors.

## Product Principles

1. **Review is the main job.** Entries mostly arrive in bulk. Checking, correcting and refiling many rows deserves
   more design attention than adding one.
2. **Per-currency truth.** Show amounts in the currency they happened in. A converted figure is a view, always
   labelled as one.
3. **Nothing is trapped.** Whatever can be imported or entered can be exported, in a documented format.
4. **Every account is a whole, private ledger.** Household members are peers. No screen assumes a shared pot or a
   person who only watches.
5. **Built for the people who use it.** No sign-up funnel, no upsell, no feature whose only purpose is to impress a
   visitor. A screen earns its place by helping someone trust or understand their month.
