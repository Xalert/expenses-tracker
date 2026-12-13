# Project sweep, 2026-12-09

A review of the whole repository for defects: the service layer, import and export, dates and currency
conversion, accounts and Server Actions, the interface (read as code and driven in a browser), deployment and
operations, the documents, and the Statement Importer.

**How it was done.** Eight reviewers (Claude Opus subagents) each took one area. A finding was kept only with a
proof that was run: a test that asserts the correct behaviour and failed, a browser script with its screenshot, a
shell harness with its output, or the two contradicting lines quoted. The lead session re-ran every proof before
it was written down here. The proof tests are in `tests/audit/`, one `it` per finding, named by the IDs below; after
the fixes they are the regression tests.

**How to read the status column.** *Fixed*: changed in the same pull request as this report. *Recorded*: left as
it is on purpose and written into `docs/DECISIONS.md` "Known gaps", with the reason given under the finding.

Severity: **high** = wrong money, data loss, or a crash on a normal path; **medium** = a wrong result or a blocked
task on a realistic path; **low** = an edge case, a cosmetic fault, or a document that is out of date.

## Summary

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| OPS-1 | high | `db:reset --yes` and `reset-password.mjs` reach the real dev database through another spelling of its URL | Fixed |
| AUTH-1 | medium | A names-only profile save resets the /account password-guess counter | Fixed |
| CORE-1 | medium | In a group scope, /categories offers Remove and the kind switch for a category used in another group | Fixed |
| TIME-4 | medium | During a rates outage, a date before every stored rate is converted at a later day's rate | Fixed |
| TIME-5 | medium | A budget in a currency no wallet holds counts no spending | Fixed |
| IMPEXP-4 | medium | The app's own backup cannot be imported past about 25,000 entries | Fixed |
| UICODE-3 | medium | `?wallet=` outside the selected group: the list is filtered, the chip and day strip are not | Fixed |
| UICODE-5 | medium | The Add dialog over an edit page repeats every field id | Fixed |
| OPS-2 | medium | `pg-major-upgrade.sh` cannot write its dump into a Docker-created `./backups` | Fixed |
| IMPORTER-1 | medium | A move left out as "same wallet" stays left out after the wallets are changed | Fixed |
| IMPORTER-3 | medium | Removing the earlier of two overlapping exports leaves the later one's rows unticked | Fixed |
| UILIVE-1 | medium | On a phone, any past month of /transactions scrolls sideways | Fixed |
| AUTH-1b | low | A names-only profile save is refused while locked if the password field is filled | Fixed |
| AUTH-2 | low | Parallel sign-in attempts all get past the five-failure limit | Fixed |
| AUTH-3 | low | Signing out a device with an id above 2147483647 answers 500 | Fixed |
| AUTH-4 / UICODE-1 | low | Ids above 2147483647 in `?wallet=`, `?category=`, `?tag=`, `?group=` answer 500 | Fixed |
| CORE-2 | low | A transfer's two wallets cannot be swapped when one is archived | Fixed |
| CORE-3 | low | Tags sort by UTF-16 code unit, not by code point as SPEC says | Fixed |
| CORE-4 | low | Amounts near 2^53 minor units are accepted and then lose precision | Fixed |
| CORE-5 | low | "1,500" in a three-decimal currency is read as 1.500 | Recorded |
| TIME-1 | low | Converted amounts round exact halves down | Fixed |
| TIME-2 | low | Whole-percent figures lose a percent to floating point | Fixed |
| TIME-3 / UICODE-2 | low | January 1900, which the pickers offer, answers 500 | Fixed |
| TIME-6 | low | One converted month shows two totals (Overview and /reports) | Fixed |
| UICODE-4 | low | A tiny negative converted balance shows "-€0.00" | Fixed |
| UICODE-6 | low | Two class overrides on shared controls have no effect | Fixed |
| UILIVE-2 | low | A name at its maximum length without spaces pushes the Add form and the wallet edit header off a phone screen | Fixed |
| UILIVE-3 | low | The group switcher's hidden "Go" button is a Tab stop | Fixed |
| UILIVE-5 | low | Very large amounts widen the page at 375px, and a day total can wrap after its minus sign | Fixed |
| IMPEXP-1 | low | A CSV export filtered by category, tag or amount writes rows for unused wallets | Fixed |
| IMPEXP-2 | low | The CSV of an account with a transfer between two same-named wallets cannot be imported back | Recorded |
| IMPEXP-3 | low | A semicolon CSV that starts with a blank line is refused | Fixed |
| OPS-3 | low | A backup written while the clock is behind is pruned by the run that wrote it | Fixed |
| OPS-4 | low | Five statements in SPEC about the build and the database module are out of date | Fixed |
| OPS-5 | low | `.env.example`, SELF-HOSTING and a DECISIONS row are out of step with the code | Fixed |
| IMPORTER-2 | low | Remembered wallets bring back wallets the context file left out as archived | Fixed |
| IMPORTER-4 | low | "Use these" does not re-check pairs, so a hidden row blocks the download | Fixed |
| IMPORTER-5 | low | A Wise conversion with a zero-decimal currency is not recognised | Fixed |
| IMPORTER-6 | low | `chunkText` can return a piece longer than its limit | Fixed |
| IMPORTER-7 | low | STATEMENT-IMPORTER.md describes the old rule for own-account transfers | Fixed |

Forty findings: one high, eleven medium, twenty-eight low. Thirty-eight are fixed in this pull request and two are
recorded. No finding lets one user reach another user's rows, and none stores a wrong amount on a realistic path.

### Second pass

After the fixes, a code review of the whole change and a second sweep (see "Second pass" below) added these.

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| REVIEW-2 | medium | The 65 MB body limit raised for backups applied to every form, the sign-in form included (from the IMPEXP-4 fix) | Fixed |
| REVIEW-1 | low | The budget editor lists a currency once per wallet that holds it (from the TIME-5 fix) | Fixed |
| REVIEW-3 | low | A converted view of a period before 1999 stops rate fetching for every view for ten minutes | Fixed |
| REVIEW-4 / SWEEP2-3 | low | The reset guard of OPS-1 still calls `127.1`, `localhost.`, `2130706433` and similar hosts safe | Fixed |
| REVIEW-5 | low | Four tests start their database inside the test body and time out under load | Fixed |
| REVIEW-6 | low | A zip holding one file named `.json` gets the 64 MB allowance whatever is in it (from the IMPEXP-4 fix) | Fixed |
| SWEEP2-1 | low | A Spendee row of type `constructor` or `__proto__` crashes the import preview | Fixed |
| SWEEP2-2 | low | A backup with `archivedAt` in year 0 passes the preview and fails in the write | Fixed |
| SWEEP2-4 | low | A repeating entry saved before the amount cap keeps writing entries above it | Fixed |
| LIVE2-1 | medium | The Add dialog opened over a directly loaded `/wallets/<id>/edit` or `/wallets/new` turns into the full page and loses what was typed | Fixed |
| LIVE2-2 | medium | Without JavaScript, a refused save of an entry drops the chosen category and wallet | Fixed |
| LIVE2-3 | medium | Without JavaScript, the entry form can only save today's date | Fixed |
| LIVE2-4 | low | Without JavaScript, the Expense / Income / Transfer switch on `/transactions/new` does not change the form | Fixed |
| LIVE2-5 | low | The group switcher drops keyboard focus after a change | Fixed |
| LIVE2-6 | low | A 40-character group name without spaces scrolls /wallets sideways on a phone | Fixed |
| LIVE2-7 | low | A 60-character wallet name scrolls /recurring sideways on a phone | Fixed |
| LIVE2-8 | low | Stat-card figures are cut with an ellipsis and the full value is shown nowhere | Fixed |
| LIVE2-9 | low | Accent-coloured links on the page background have 4.19:1 contrast in the light theme | Fixed |
| LIVE2-10 | low | Empty states put an `h3` straight under the page's `h1` | Fixed |
| LIVE2-11 | low | A wrapped pill draws its text into its rounded corners (from the UILIVE-2 fix) | Fixed |

Twenty more: four medium, sixteen low; all twenty fixed. In all, sixty findings: fifty-eight fixed and two
recorded.

## Operations and documents (OPS)

Proof: `tests/audit/OPS-reset-guard.test.ts`; shell harnesses with a stub `docker`, `psql` and `pg_dump`.

### OPS-1 (high): the reset guard compares the database URL as a string

`scripts/reset.ts` treats `DATABASE_URL` as a scratch database, and so honours `--yes`, whenever it is not
character-for-character equal to the default development URL. `scripts/reset-password.mjs` refuses the default
database with the same comparison. The `expenses` database on the development Postgres holds the owner's real
data, and SPEC, CLAUDE.md and DEVELOPMENT.md all state that `--yes` can never wipe it.

`DATABASE_URL=postgresql://expenses:expenses@localhost:5433/expenses npm run db:reset -- --clean --yes` empties
every table without asking. So do `@127.0.0.1:5433`, `@LOCALHOST:5433`, a trailing `?sslmode=disable`, and other
credentials. The proof mocks the database: with each of those URLs `wipeAllData` is called once; with the exact
default URL it is not.

Fix: one function decides "this is the default development database" from the parsed URL (protocol, loopback host,
port, database name), ignoring credentials and query; both scripts use it, and a URL that cannot be parsed never
counts as a scratch database.

### OPS-2 (medium): the upgrade script writes its dump as the calling user

`deploy/pg-major-upgrade.sh` creates `backups/` and redirects `pg_dump` into it from the host shell. On Linux the
Docker daemon creates a missing bind-mount folder as root, and SELF-HOSTING tells the operator to run the backup
service (which creates that folder) before upgrading. An operator in the `docker` group then gets "Permission
denied" on the dump. The script rolls back cleanly, so nothing is lost, but the documented upgrade cannot be done
without root. Shown with a stub `docker` and a `backups/` folder the user cannot write.

### OPS-3 (low): a new backup can be pruned by the run that wrote it

The backup service names a dump by the clock and then keeps the newest `BACKUP_KEEP` files by name. On a machine
whose clock is behind at boot (a Raspberry Pi without a clock chip, before time sync), the new file sorts oldest:
the run logs "Backup written", deletes that file, and exits 0. Existing backups are not touched. Shown by running
the rendered script under `dash` with twelve newer dumps present.

### OPS-4 and OPS-5 (low): documents out of step

- SPEC said `public/` holds only a `.gitkeep`; that operator scripts are copied in the Dockerfile's runner stage;
  that `createTestDatabase()` is exported from `src/db/index.ts`; and gave two money columns as `int`. A sentence
  end was repeated.
- `.env.example`, SELF-HOSTING and a comment in `src/lib/config.ts` listed what `EXCHANGE_RATES` drives without
  /reports and budget progress.
- SELF-HOSTING and a comment in `deploy/compose.yaml` said a clone shares the Compose project name (and so the
  data volume) with the prebuilt setup. That holds only when the clone's folder is named `expenses-tracker`.
- DECISIONS said the environment variable table lives only in the README; it lives in SELF-HOSTING.

## Accounts and Server Actions (AUTH)

Proof: `tests/audit/AUTH-actions.test.ts`, `AUTH-export-route.test.ts`.

### AUTH-1 (medium) and AUTH-1b (low): the /account password limit and names-only saves

`updateProfileAction` ran through the password limiter whenever the "Current password" field was filled, and the
limiter cleared its counter after any call that succeeded. `updateProfile` checks the password only when the user
ID or email changes. So four wrong guesses on the change-password form, then a profile save with the same user ID
and any text in the password field, cleared the counter: the limit of five never triggered. The reverse also
happened: while locked, a names-only save with the field filled (a password manager does this) was refused,
although SPEC says such a save is never refused.

### AUTH-2 (low): the limiter is checked before the slow password check and updated after it

Twelve sign-in attempts sent at once for one user ID were all checked against the password; the limit is five.

### AUTH-3 (low) and AUTH-4 / UICODE-1 (low): ids larger than a Postgres integer

`signOutSession` passed an unchecked id to the database; `2147483648` produced a database error and a 500. The
list's URL parser accepted ids of up to 15 digits, which the service then rejected with an error that
`/transactions` and `GET /api/export/transactions` did not catch (`?wallet=3000000000`, also `category`, `tag`,
`group`). Other id parsers in the code already stop at 2147483647.

## Core services (CORE)

Proof: `tests/audit/CORE-findings.test.ts`.

### CORE-1 (medium): category usage counted in two scopes

With a wallet group selected, `listCategoriesWithUsage` counted a category's entries inside the group only, while
its repeating entries and the services' own checks are account-wide. For a category used only in another group
the row offered plain "Remove" with the confirmation "It has no transactions" and "Make it an income category".
Both were refused by the service, and the form that moves the entries to another category never appeared in that
scope.

### CORE-2 (low): swapping a transfer's wallets

A wallet that already belongs to a transfer may stay on it after being archived, but only on the same side.
Correcting a transfer entered the wrong way round was refused with "The destination wallet is archived."

### CORE-3 (low): tag order

Tags were compared with `<`, which orders by UTF-16 code unit; SPEC and the category order use code points. An
emoji-named tag sorted before a fullwidth "Ａ".

### CORE-4 (low): no upper bound on amounts below 2^53

`parseAmount("90071992547409.91", "EUR")` was accepted and then formatted as "…409.90"; a balance just past
2^53 minor units was rounded silently. The sizes are not realistic; the fix is a cap far below the range where
arithmetic stops being exact.

### CORE-5 (low): a lone comma in a three-decimal currency

"1,500" is refused for EUR (three decimals in a two-decimal currency) but read as 1.500 for KWD, BHD, OMR, JOD,
TND, IQD and LYD: a thousandfold error if the comma was meant as a thousands separator. The code follows SPEC's
rule (a lone comma is the decimal separator). Recorded rather than changed: refusing the text would also refuse a
correctly typed "1,500" meaning one and a half.

## Dates, conversion and aggregation (TIME)

Proof: `tests/audit/TIME-dates-fx.test.ts`.

### TIME-4 (medium): outage fallback in the wrong direction

SPEC says that while the rates provider is down, each date uses the most recent stored day on or before it. When
the stored rates all came after the date, `tableOn` used the first stored day instead. With only 26 October to 6
November stored and the provider down, a $100 expense on 15 January was counted in the year report at the 26
October rate, with no note; it should be left out and USD listed as not counted.

### TIME-5 (medium): budgets and the currencies held

The Overview and /categories passed a conversion to `getMonthBudgets` only when the wallets hold more than one
currency. A budget may be in a currency no wallet holds (its last wallet was deleted, or a backup created it).
With wallets in one other currency there was no conversion, so the budget showed nothing spent and "not counted:
no exchange rate".

### TIME-1, TIME-2 (low): floating point in rounding

`convertMinor` divided before multiplying, so 29 US cents at 2 USD per EUR (exactly 14.5 euro cents) became 14,
against the documented "half away from zero". `budgetPercent` and `percentChange` did the same with percentages:
€145 of €500 showed "28% spent".

### TIME-3 / UICODE-2 (low): the first month the pickers offer

January 1900 passed validation and was offered by the month grid and the period switchers, but the month views
compute the previous month, the previous year and a seven-day look-back for rates, all before 1900 and all
rejected with a plain error: `/?month=1900-01` and `/reports?month=1900-01` always answered 500.

### TIME-6 (low): two rounding grains

The Overview rounds a converted sum once per date, kind and currency; the /reports month view rounds once per
date, kind, currency, category and group and then adds. Three $3.33 expenses in three categories on one day show
€5.00 on one page and €5.01 on the other.

## Import and export (IMPEXP)

Proof: `tests/audit/IMPEXP-probes.test.ts`, `IMPEXP-backup-size.test.ts`; `IMPEXP-roundtrip.test.ts` is a passing
round-trip check of a full account through the backup and the CSV.

### IMPEXP-4 (medium): backup size against the import limit

The backup route writes indented JSON, about 207 bytes for a plain entry. Every import was limited to 5 MB, and a
backup cannot be split. An account of 30,000 entries (the documented limit is 50,000) wrote a 6.2 MB backup that
the same app refused with "Split it into smaller files."

### IMPEXP-1 (low): unused wallets in a filtered CSV

SPEC: unused wallets get wallet rows only in an export with no filter other than wallet or group. The check read
`categoryId` and `tagId`; the route passes `categoryIds`, `tagIds` and the amount bounds, which were never read.

### IMPEXP-2 (low): a transfer between two wallets with one name

In a CSV a wallet is its name and currency. A transfer between two "Cash · EUR" wallets exports as a row from
Cash to Cash, which the importer refuses, and one refused row blocks the file. SPEC said re-importing the CSV of
such an account adds nothing. Recorded as a limit of the CSV format; the JSON backup carries such accounts.

### IMPEXP-3 (low): leading blank line

The delimiter was detected on the first line even when it was empty, so a semicolon or tab file with a leading
blank line was read as comma-separated and refused with "Missing columns".

## Interface, read as code (UICODE)

Proof: `tests/audit/UICODE-components.test.tsx`, `UICODE-url-params.test.tsx`.

### UICODE-3 (medium): a wallet filter outside the selected group

SPEC: an explicit `?wallet=` wins over the group. The list did show that wallet's entries, but the page looked the
wallet up among the selected group's wallets only: the Wallet chip showed no filter, and the day strip showed the
group's totals in the group's currency above rows from another wallet. Reached by opening a wallet page, switching
group, and following the page's link to its entries.

### UICODE-5 (medium): duplicate ids under the Add dialog

On `/transactions/<id>/edit`, the transfer edit page and `/recurring/<id>/edit`, the Add dialog (the floating
button or **N**) rendered a second form with the same element ids as the page's form. Inside the dialog, clicking
the "Amount" label focused the field of the page behind it, the groups were labelled by the page's headings, and
the note field lost its label.

### UICODE-4 (low), UICODE-6 (low)

A balance of minus one won converted to euros showed "≈ -€0.00". Two class overrides (`w-24` on the budget
currency select, `h-10` on the group switcher) lost to the shared control's own classes, as CLAUDE.md warns.

## Interface, in a browser (UILIVE)

A production build on a throwaway database, driven with Playwright and the system Chrome: every route at 1440,
1024, 768 and 375 pixels wide, light and dark, as the demo account, as a new account with nothing in it, and as an
account filled through the interface with edge data (names at their maximum length without spaces, emoji and
right-to-left text, amounts from 0.01 to the largest the form took, a yen and a dinar wallet, entries in 1971 and
2030, a cross-currency transfer, archived rows). The proofs are browser scripts and screenshots, kept outside the
repository; the fixes were checked by running the same scripts against a new build.

### UILIVE-1 (medium): the month links under the list do not wrap

On `/transactions` for any month but the current one, the row "‹ October 2026 · This month · December 2026 ›" is
482 pixels wide and does not wrap, so at 320 to 414 pixels the whole page scrolls sideways and the last link is cut
off. The current month has no "This month" link, which is why the 375-pixel layout test (current month only) passed.

### UILIVE-2 (low): unbroken names at their maximum length

A wallet name of 60 characters or a category name of 40, without a space, made its pill run out of the card on
`/transactions/new` and in the Add dialog, and the wallet edit page's header did not wrap. Everywhere else such
names are cut with an ellipsis.

### UILIVE-3 (low): an invisible Tab stop

With scripts on, the group switcher keeps its no-JavaScript "Go" button for screen readers only, but it stayed in
the Tab order: focus landed on a one-pixel control and nothing on screen showed it.

### UILIVE-5 (low): very large amounts at 375 pixels

The Overview's headline and a wallet page's balance ran out of their card for amounts in the billions, and the
joined day total "-€1,000,000,000.00 · +¥1,234,567 · -KWD 12.345" could break right after the last minus sign, so
the next line read as a positive amount.

The sweep also confirmed CORE-4 on screen: an entry typed as €90,071,992,547,409.91 was listed as …409.90.

Found sound in the browser: no overflow, console error or 5xx on any route for the demo and the empty account; the
floating Add button never covers the last row; dialog buttons stay reachable down to 375×600; a refused save keeps
the dialog open with everything typed; Escape, back and forward, reload and a double-click on submit behave; 65
hostile URLs each give a clean 404, an ignored parameter or a clear message, and `returnTo=//example.com` never
leaves the site; Tab order, pill pickers, the date picker and popovers work from the keyboard.

## Statement Importer (IMPORTER)

Proof: `tests/audit/IMPORTER-page.test.ts` (the page script in a Node VM, calling the page's own handlers),
`IMPORTER-csv-contract.test.ts`. The CSV writer itself held up: everything it wrote imported into the app with no
problems.

### IMPORTER-1 (medium): "same-wallet move" is never undone

Both rows of a move between two balances of one wallet are left out of the CSV. When the user then puts the two
statements in different wallets, the rows stayed left out with a reason that was no longer true, and a real
transfer was missing from the CSV.

### IMPORTER-3 (medium): overlap marks outlive the file they point to

With two overlapping exports of one account, the later file's shared rows are unticked as "also in" the earlier
one. Removing the earlier file left them unticked.

### IMPORTER-2, IMPORTER-4 (low): wallets the context file left out

A remembered transfer rule or account silently put a wallet back into the list, including one the tracker's
context file left out as archived; the app then refuses the whole CSV. "Use these" removed such a wallet and added
it back in the same handler, and did not re-check pairs, leaving a row that blocked the download while "Needs
attention only" hid it.

### IMPORTER-5, IMPORTER-6, IMPORTER-7 (low)

The Wise conversion pattern required decimals on both amounts ("Converted 100.00 EUR to 16,000 JPY" was not
recognised; the wording for yen is assumed, not taken from a real export). `chunkText` could return a piece over
its limit. STATEMENT-IMPORTER.md still said the model returns no category for an own-account transfer.

## Second pass

**How it was done.** With every fix merged, the checks were repeated: typecheck, lint, the whole test suite, the
browser scripts of the first pass against a new build, and the Playwright end-to-end suite. Then `/code-review` at
high effort read the whole change (IDs `REVIEW-n`), and two more reviewers swept again: one over the services and
actions the first pass had covered thinly and over the behaviour of the fixes (`SWEEP2-n`), one in a browser
(`LIVE2-n`). The same rule held: no proof, no finding. Proof: `tests/audit/REVIEW-findings.test.tsx`,
`SWEEP2-import.test.ts`, `SWEEP2-reset-guard.test.ts`, `SWEEP2-amount-cap.test.ts`.

**What the repeated checks showed.**

- The browser scripts on the new build: UILIVE-1, 2 and 3 gone. UILIVE-5 was not: the Overview still scrolled
  sideways at 375 pixels, because a wallet row's balance column is a fixed 112 pixels and a balance in the billions
  ran out of it. The column now grows to 60% of the row and wraps past that. After that, 144 route, width and theme
  combinations for the demo account and 144 for the edge account show no overflow and no error.
- A backup of 16.5 MB (45,000 entries) uploaded through the running server reached the preview ("Import 45,000
  entries"), so both raised body limits work in a real server.
- The end-to-end suite failed in one place, for the right reason: its "over the server's limit" case still posted
  6 MB and expected the old message. It now posts 66 MB once (in one browser; three at a time made other tests'
  requests fail) and a second case checks that a 6 MB CSV that reaches the server is refused by the action. 239
  pass, 2 skipped.

### REVIEW-2 (medium): the raised body limit was global

`serverActions.bodySizeLimit` and `proxyClientMaxBodySize` have one value for the whole app, so raising them to
65 MB for the backup upload let every Server Action carry 65 MB, the unauthenticated sign-in and registration
forms included (before: 6 MB and 10 MB). The sign-in identifier had no length limit and its text became a limiter
key kept for fifteen minutes. Fixed in two places: the proxy answers 413 for a post above 1 MiB anywhere but
`/data`, and passwords (1024) and email addresses (320) have a maximum, with an over-long sign-in field refused by
the ordinary message before the limiter or the hash sees it. A post without a `Content-Length` is still held only
by the 65 MB limit (recorded).

### REVIEW-1 (low): one currency per wallet in the budget editor

The TIME-5 fix dropped the de-duplication of the held currencies on /categories, and the same list fed the budget
form: with two EUR wallets it showed a select with EUR twice where one currency should show none.

### REVIEW-3 (low): the provider has no rates before 1999

Frankfurter answers a range that ends before 4 January 1999 with 404 (checked against the live service). That
counted as an outage: every fetch stopped for ten minutes, each time such a period was opened in a converted view.
Earlier days are no longer asked for.

### REVIEW-4 / SWEEP2-3 (low): the reset guard, again

The OPS-1 fix recognised loopback as a list of names. `127.1`, `2130706433`, `0x7f.1`, `0`, `localhost.` and
`[::ffff:127.0.0.1]` all connect to the same server (the proof resolves each with `dns.lookup` and parses each as
`pg` does) and were called safe, so `db:reset -- --yes` would still have wiped the real database without asking.
The guard no longer looks at the host: database `expenses` on port 5433 is the real data wherever it is said to be.

### REVIEW-5 (low), REVIEW-6 (low)

Tests in four files created their PGlite database inside the test body, so its start counted against the five
second test timeout; the reviewer saw two time out in full runs. They now do it in a hook. A zip whose only
importable file is named `.json` got the 64 MB allowance from the name, so up to 64 MB was inflated and decoded
before the content was looked at; the first 256 bytes of that file are now inflated on their own and decide.

### SWEEP2-1 (low): inherited properties as Spendee types

The Spendee reader looked a row's Type up in a plain object, so `constructor` found `Object`, the row passed as a
valid type with no category, and `previewImport` threw. The same pattern was in two places a file cannot reach
(the bulk-edit bar's echoed operation, a calendar key table); all three now test own properties.

### SWEEP2-2 (low): a timestamp Postgres cannot store

A backup's `archivedAt` passed with anything `Date.parse` reads. Year 0 is refused by Postgres, so the preview
said "ready" and the import then failed (rolled back, nothing partial). The instant must now fall on a supported
date; it is the only stored timestamp a backup carries.

### SWEEP2-4 (low): a repeating entry above the cap

CORE-4 capped every path that takes an amount, but a repeating entry saved earlier with a larger one kept creating
entries of that amount, which the account's own backup could then not import. Such a rule is now paused when due,
like one whose wallet is archived, and says to edit the amount.

### LIVE2-1 to LIVE2-11: the second browser pass

Proof: Playwright scripts against the production build, re-run by the lead session for LIVE2-1, 2, 5, 6 and 7
before the fixes and again on the final build. The scripts are not in the repository; the fixes are pinned by
`tests/audit/LIVE2-entry-form.test.tsx` and `LIVE2-layout.test.tsx`. Each item says what was found, then what was
done.

- **LIVE2-1 (medium).** Load `/wallets/<id>/edit` or `/wallets/new` directly (a reload or a new tab), press N, and
  use "+ New category" or save: the dialog becomes the full `/transactions/new`, the amount, note and wallet are
  reset, and an unsaved wallet edit behind it is gone. Every other page, the entry, transfer and repeating edit
  pages included, behaves. The cause is in Next.js: it intercepts the dialog routes for any request that carries
  `Next-URL`, and a refresh behind the open dialog refetches the page with `Next-URL` set to that page's own path,
  so the page came back as its own dialog. *Fix:* the two wallet forms are plain pages now and only
  `/transactions/new` is intercepted (the owner's choice between that and making N a full navigation on those
  pages); a save redirects to the wallet. Pinned by `tests/audit/LIVE2-dialog-routes.test.ts` and an end-to-end
  test in `e2e/entries.spec.ts`. *What was tried first:* a rule in the proxy that drops `Next-URL` when it
  equals the path fixed the dialog and passed its own end-to-end test, and then the whole suite hung: every page's
  own filter and month links are prefetched with `Next-URL` equal to their path, Next.js answered each changed
  request with a redirect to a new `_rsc` value, and the client retried without end (1,656 requests in four seconds
  on /transactions). Narrowed to the three dialog routes it still looped on `/transactions/new`, because Next.js
  removes the prefetch header before the proxy runs. The rule was taken out.
- **LIVE2-2 (medium).** Scripts off, `/transactions/new` or an entry's edit page: after a refused save the amount,
  note and tags are kept, but no category is selected and the wallet falls back to the first one, while the error
  still names the submitted wallet's currency. On an edit page a changed category goes back to the stored one.
  *Fix:* the form's state starts from the echoed values on the render that follows a refusal.
- **LIVE2-3 (medium).** Scripts off: the date is a hidden input and its three buttons do nothing, so a new entry is
  always dated today and an entry's date cannot be changed. DECISIONS says every form works without scripts.
  *Fix:* until hydration every date picker is a native date input, shown only when scripts are off.
- **LIVE2-4 (low).** Scripts off: ticking Income or Transfer on `/transactions/new` leaves the expense form;
  `?kind=income` and `?kind=transfer` work, but the page links to neither. *Fix:* without scripts the switch is
  three links; an entry's edit page takes `?kind=` too.
- **LIVE2-5 (low).** Changing the group from the keyboard moves focus to the document (the select is remounted).
  *Fix:* focus returns to the switcher after a change made in it, and only then.
- **LIVE2-6, LIVE2-7 (low).** A group name of 40 characters without a space widens /wallets to 581 pixels at 320
  and 375; a 60-character wallet name widens /recurring to 519. *Fix:* both wrap. A hunt over 37 routes and open
  states with maximum-length names found eight more of the family (form labels, card headers, empty states, the
  Overview's small heading, the group panel's buttons, the /reports group pills, the wallet page's heading, a
  3-pixel overflow on /reports); all fixed, none left at 320, 375, 768 or 1440.
- **LIVE2-8 (low).** The Overview's Net and Pace cards, a wallet page's In / Out cards and the /reports Income and
  Expenses cards truncate without a `title`: at 320 pixels ordinary amounts read "€5,724.…", and at 375
  "+lei 29,463…". *Fix:* a figure in a card is never cut: it shrinks to fit the card's width and wraps below
  14 pixels; the wallet cards on /wallets follow the same rule.
- **LIVE2-9 (low).** `--accent` #BC522C on `--background` #F4EFE7 is 4.19:1 at 12 to 13 pixels: "This month",
  "This year" and "All of 2026" on /reports, "Day by day on the Overview", "This month" on /categories. *Fix:* link
  text uses the link token everywhere (5.15:1); the accent badge's text, 3.8:1 on its own fill, uses the soft
  foreground. No failures left on 17 pages, two accounts, two themes.
- **LIVE2-10 (low).** `EmptyState` renders an `h3` under the page `h1` on the Overview, /transactions, /wallets,
  /reports and /recurring. *Fix:* an `h2` by default, an `h3` inside the Add dialog.
- **LIVE2-11 (low).** A name that wraps inside a pill touches the pill's rounded corners at 320 and 375. *Fix:* the
  radius is half the one-line height and the pill has vertical padding; a one-line pill is unchanged.

Found sound in the second browser pass: the Add dialog over thirteen kinds of page with its `add-` ids; a wallet
filter outside the selected group; the group switcher with and without scripts; the month lower bound on every
period page; the import limits; reports navigation and drill-down; the same month's expenses on the Overview,
/categories, /reports and /transactions in five views (November, all in EUR: €2,217.02 on all four); repeating
entries on the 31st and 29 February; a Spendee pair with a transfer; the backup round trip (identical except two
category colours, which an existing category keeps by rule); one `h1`, names for every control and no broken
`aria-` reference on fifteen pages.

**The final state.** With the second pass's fixes in: typecheck and lint clean, 1,381 unit tests and 245 end-to-end
tests pass (2 skipped: the 66 MB upload runs in one browser only; 239 before the LIVE2-1 fix and its two tests). The second browser pass's scripts were re-run on
the final build: no overflow on any route at 320 or 375 for the demo and edge accounts, no contrast failure, no
skipped heading level, the no-JavaScript entry form keeps its picks, takes a date and switches kind.

Found sound in the second sweep: 23 hostile backups (dangling and duplicate ids, legs that disagree, amounts and
dates out of range, a name of a million characters, wrong types, a future version, `__proto__` keys) each give a
problem in the preview or a clean import; the import size rule with a BOM, leading whitespace, `.JSON`, a folder
or `__MACOSX` in the zip; every interleaving of the limiter's count, undo and reset; every write path against the
amount cap, and an account that already holds a larger amount still lists and exports; category counts in a group
scope; period bounds; /reports totals against rows when a currency has no rate; bulk edit's "all matching" against
the list; repeating-entry arithmetic and form parsing; budgets; manual rate chains; wallet group actions.

Suspected in the second sweep and not proven: a Spendee transfer A→B beside C→A with the same second, note and
amount is refused as ambiguous although only one pairing is valid (the recorded rule refuses competing rows; only
the message is inexact); creating a repeating entry more than 300 occurrences back says "and 300 later dates"
while the rest follow on later requests; changing a rule's next date to today after today's entry exists adds a
second entry for today.

## Suspected but not proven

Not counted above. Each is a place a reviewer believed was wrong and could not show.

- `safeReturnTo("/..//evil.com")` is accepted and normalises to a path starting `//`. How the client router follows
  a redirect to it was not checked; `returnTo=//example.com` itself is refused.
- `ALLOW_REGISTRATION` keeps registration open for any value that is not `false`, `0`, `no` or `off`, a typo such as
  `disabled` included.
- `updateTransfer` reads the transfer outside its database transaction and returns it afterwards; a delete landing
  in between would return nothing where the type promises a transfer.
- An entry created while its wallet or category is being deleted can end in a foreign-key error (a 500). The delete
  side now locks its row; the insert side does not. Recorded in DECISIONS.
- `getDailyRates` takes "today" from the server's clock while stored days are judged in UTC, and one failed range
  marks every converted view incomplete for ten minutes. Recorded in DECISIONS.
- The CSV row limit also counts wallet and category rows, so an account of exactly 50,000 entries may export a CSV
  it cannot import in one piece.
- Bulk edit's "Select all N matching" stays ticked across a page or filter change (the count and the confirmation
  are redrawn). Without JavaScript, "Select all shown" is carried into the next filter change, and the category
  filter drops an unknown id where the tag filter keeps it.
- Opening another row on /transactions discards unsaved edits in the open one without asking.
- `pg-major-upgrade.sh`: if the last `up -d` fails after the app has started on the new database, the rollback
  leaves what the app wrote in that moment in the new volume only. Recorded in DECISIONS.
- Statement Importer: a Wise PDF that repeats its header on every page may add header text to a row split across a
  page break; Wise and Revolut PDF amounts without decimals are not read; the ING Business foreign amount may be
  read a hundred times too large if printed with a decimal point; nothing warns when the CSV passes the app's import
  limits. Recorded in DECISIONS.

## Checked and found sound

- Every Server Action calls `requireUser()` first (sign-in, registration and sign-out excepted); no redirect sits
  inside a `try`. Another user's id behaves like a missing one in every write path, including ids nested in a
  payload. Deleting an account empties every table the user owns and leaves other users' rows alone.
- Transfers: same wallet refused, cross-currency amounts required, legs cannot be edited or deleted on their own.
  No service path can break the `transactions_kind_shape` constraint.
- Balances on boundary days, reconcile with a zero difference, search escaping, amount filters for JPY and KWD,
  stable pagination order.
- `todayInZone` at the date line; no service reads the clock; month arithmetic at month ends and leap days;
  repeating entries (locked, capped, idempotent, paused by an archived wallet or category).
- Rates: manual and provider precedence, cross rates, same-currency conversion, malformed provider answers.
- A full account (four currencies, archived rows, tags, budgets, repeating entries, cross-currency transfers,
  manual rates, formula-like notes) survives backup → import → backup unchanged, and CSV → import → CSV unchanged.
- CSV reading: BOM, CRLF, quoted line breaks, decimal comma, `;` and tab, invalid dates and currencies refused.
- Dialogs (focus, Escape order, scroll lock), popovers, the date picker, charts with empty or zero data; no
  clock or locale read during render; every `(app)` page has its null `@modal` page.
- `drizzle-kit check` and a dry `generate` report no drift between the schema and the migrations; every path and
  function the documents name exists; both Compose files render and their backup services are identical; the
  upgrade script's success and rollback paths; `getDb()` retry; the release script's refusals.
