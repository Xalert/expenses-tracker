# Changelog

Notable changes, newest first. Add a line under "Unreleased" with a change worth telling self-hosters about;
`make release VERSION=x.y.z` turns that section into the release's own (when it is empty, the commit subjects since
the last tag are used instead) and starts a new one. See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#releasing).

## Unreleased

- The Docker image runs on Node 26 (the current LTS) instead of Node 24, and on Next.js 16.5.
- Fixes from a second review ([report](docs/audits/2026-12-24-bug-sweep.md)):
  - Import: starting the same import twice (a second tab, or trying again while the server was still working on the
    first) no longer adds every entry twice; the second run skips what the first added.
  - Import: choosing other files while a preview is being prepared no longer shows the old preview for the new files.
  - Import: a CSV row whose cells have moved one column over is refused, with what to do about it: one with more cells
    than the header, one with an amount written `12,50` without quotes (it was stored as 12.00 in a category "50"), sent or
    received, and an expense or income with a receiving wallet. A cell in quotes may stand between spaces.
  - Import: a CSV in an old encoding (Excel's plain "CSV" on Windows) is refused with what to do about it; its accented
    letters used to be destroyed. Excel's "Unicode Text" can be read.
  - Import: a file you corrected can be chosen again without reloading the page, and the confirmed import is the one
    that was previewed, also when the file or the selected wallet group changed since.
  - Import: a NUL character or half an emoji no longer passes the preview and then fails the import; a blank first row is
    skipped; a large file in a wrong layout lists its problems instead of failing; a file with nothing but its header row is
    no longer called "already in your account".
  - Export: the CSVs of single months give the same starting balance for wallets that share a name. The wallets &
    categories file no longer offers the Statement Importer wallets of an archived group.
  - `deploy/pg-major-upgrade.sh`: after a second major upgrade, the printed way back returns to the version before it, not
    to the database of before the first upgrade. If you have upgraded twice already: the line printed by the second run
    is wrong; your data is on the volume it names as the old one, and in the `before-postgres-…` dump.
  - Self-hosting guide: `POSTGRES_PASSWORD` takes URL-safe characters only; URL-encoding others, as the guide offered,
    never worked. Building without Docker needs Node 22.12 or later.
  - The log says "Could not connect to the database" when it cannot be reached, instead of "Database migration failed".
  - Two changes at the same moment (a category removed while a repeating entry falls due, two tags merged into each
    other, an entry saved while its wallet is deleted) no longer end in a server error for one of them. A category that is
    turned into an income category while an import, or the removal of another category, puts expenses into it no longer
    ends up with them, and one name in two spellings can no longer be added twice at once, also by reconciling a wallet.
  - Budgets and the reconcile preview show the right amount in every browser: in HUF, IDR, PKR and 14 other currencies
    Firefox and Safari showed a hundredth of it, and in Chrome an RSD budget saved unchanged was stored 100 times as
    large. Upgrade note: Docker installations need nothing. If you run the app without Docker on Node 24.13 or older and
    have a wallet in HUF, COP, IDR, PKR or RSD, see "Amounts entered on an older Node" in the self-hosting guide.
  - Repeating entries: changing the amount on the day an entry falls due no longer adds that day's entry a second time;
    a rule that was paused when it ended runs again after you give it a next date; the rhythm of a paused one can be
    changed without choosing a new date; a cleared "Until" date stays cleared
    when the form comes back with an error.
  - Converted totals: a rate of your own that starts inside the month no longer reads as "no exchange rate"; the note
    says from which day on it counts. Months ahead are converted at the latest rates. "Exchange rates could not be
    updated" is shown only for a period that lacks rates, and no longer after midnight on a server east of UTC. Days
    without rates in the middle of a year are named too, and for a currency that the provider stopped quoting the note
    says since when.
  - Reports: a category or a wallet group shows the same converted amount as the Categories page and the group's own
    report; a month compared so far says "nothing by 2 Nov 2026" instead of "nothing in November".
  - Wallets and currencies in an archived wallet group no longer decide which currency a page opens in.
  - Bulk edit: "Select all matching" changes exactly the entries of the list on screen, also when another tab has switched
    to another wallet group since. Another filter, month or group starts the selection over.
  - Choosing a wallet group in one tab changes the other open tabs too; they used to go on naming the old group, as did a
    page you came back to with Back. A budget being typed keeps its currency then. The group you had chosen before this
    update is forgotten once.
  - Transactions: filters picked, or months stepped with `[` and `]`, quickly on a slow connection all count, and the two
    keys work on keyboards that write them with AltGr or Option (German, French, Spanish, Italian); after a search the box
    keeps the focus, so that typing on no longer opens the Add dialog.
  - Saving an entry in the list under another day or month closes its row and says that it was saved. Archiving,
    unarchiving or deleting a wallet group and removing an exchange rate say so as well. Deleting the only entry of the last
    page no longer says that the list is empty.
  - Empty pages with a wallet group selected say what is true, the wallet filter marks the wallets of archived groups, and
    the list of another group's wallet keeps its filters in a month without entries.
  - Adding entries with "Keep open for another": the next one can be typed while the last one is being saved (125.50 could be
    stored as 50), and a saved duplicate's amount and note no longer come back.
  - Forms: when a save gets no answer (no connection, a restart or an update of the server), what was typed stays and a
    message says that the save was not confirmed; it used to end on an error page. The page then shows what was stored as
    soon as the server answers again. An import that got no answer is no longer called failed: it may be there.
  - Forms: a save that is refused after you have closed its row or menu, or gone to another page, says so there: an import, a
    password that was not changed, a budget.
  - Entry form: "Manage categories" and Back no longer end on an empty page, and what was typed before
    is not shown to the next person who signs in in that tab.
  - Entry form: a save that is refused when you are already typing the next entry, or have opened another row, names the
    entry it is about and leaves what you are typing alone. The message stays in view until you dismiss it, also when you
    have closed the form or gone to another page. An Add form left open overnight no longer stores "Today" under the day
    before.
  - Rows that open in place (transactions, categories, tags, wallet groups): what you type while a save is still running
    stays, and so does the row; it used to close and drop it. A row opened again before its save was done no longer shows
    the old values.
  - In Safari, searching the page for a word no longer scrolls the title of the Add dialog out of reach.
  - On the full Add page the Add button and N no longer empty the form, and what is chosen before the page has finished
    loading counts. Duplicating an entry of an archived wallet no longer offers its amount in another currency. Expense,
    Income and Transfer on a wallet's page open that form for that wallet, no longer an older draft.
  - The calendars in the Add dialog have their month arrows again, a click beside one closes only the calendar, and a double
    click on Cancel no longer leaves the page behind the dialog. Days of the neighbouring months are easier to read. Escape
    that ends an input method's composition (Japanese, Chinese) no longer closes the dialog.
  - Reconcile balance has a ± button, for keyboards without a minus (iPhone).
  - On a phone: an iPhone no longer zooms the page in when a field is tapped, pages with many currencies or very long
    names no longer scroll sideways, and the days under a chart no longer run into each other around the start and the
    end of a month. A long note on a very large day no longer sticks out of the chart. With a filter open, the page can no
    longer be dragged aside on Android. With dozens of categories in a month the split bar shows their shares again.
  - When a form is refused, the focus goes to the field at fault everywhere, so that a screen reader reads out what is
    wrong; registering, the account forms, exchange rates and budgets used to say nothing.
  - Sign-in: one browser can stay signed in over HTTPS and over plain HTTP on the same host name; before, the plain address
    sent you back to the sign-in page at the next click. Open sessions stay open.
  - A sign-in with the old password at the moment it is changed no longer stays signed in.
  - Deleting an account while another tab is saving no longer fails, and saving an entry that is being deleted no longer
    ends in an error page.
  - Archiving or deleting a wallet or a group, editing a group and setting a budget say why when they are refused.
  - A page that was open while the app was updated says so when it cannot save or import, and asks for a reload; the import
    panel used to blame the connection, and other forms said only "Something went wrong".
  - Statement Importer (once its page is published again): forint and similar amounts are written the way the app reads
    them in every browser; a payment that two statements of one account share is offered once, also when Claude read one
    of them or when one is Wise's CSV and the other its PDF; statements that print only the bank and the holder are of
    different accounts once you give them different wallets, and the card says when two statements of one wallet may be
    of the same account; a Revolut account that was moved to another Revolut company keeps its payments, payees such as
    "DHL Express" or "ALL Sports" are no longer taken for pockets, and a quotation mark in a payment's text no longer
    swallows the payments after it. Changing the wallet or the received amount of a paired transfer, "Only from" and
    Undo no longer leave half of one, and an amount you typed for a transfer in another currency is no longer given to
    another wallet by "Apply my choice". Remembered choices no longer come back after you delete them, and one that
    could not be deleted is listed again; the download no longer replaces a choice you made by hand with a suggestion,
    and a merchant deleted in another tab no longer switches the memory off.
  - A `returnTo` link can no longer lead to another site; a NUL character in a search, a name or the sign-in field no longer
    ends in an error page.
  - Data: without JavaScript the import says why it cannot start, and "Copy to clipboard" says what could not be loaded when
    there is no connection.
- Fixes from a review of the whole project ([report](docs/audits/2026-12-09-project-sweep.md)):
  - Import: a full backup (JSON) can be imported up to 64 MB, plain or zipped, so the backup of a large account (over
    about 25,000 entries) can be read back; other imports keep the 5 MB limit. Upgrade note: behind a reverse proxy,
    allow request bodies of 65 MB (nginx `client_max_body_size 65m`).
  - Import: a semicolon- or tab-separated CSV that starts with a blank line is read instead of being refused with
    "Missing columns"; refusing a CSV transfer between two wallets with the same name and currency now says why and
    points to the JSON backup.
  - Export: a transactions CSV filtered by category, tag or amount no longer adds wallet rows for wallets none of its
    rows use.
  - Converted amounts that fall exactly half-way round away from zero (29 US cents at 2 USD per EUR is €0.15, not
    €0.14); a tiny negative converted balance shows €0.00, not -€0.00; budget percentages and the Reports "+N%" no
    longer lose a percent (€145 of €500 is 29%); Reports and the Overview show the same converted total for a month.
  - During an exchange-rate outage a date earlier than every stored rate is no longer converted at a later day's
    rate: its currency is left out and named.
  - A budget in a currency no wallet holds any more counts the spending in the other currencies again, converted.
  - Month and year views start at January 1901; `?month=1900-01` and `?year=1900` used to end in a server error.
    Entries dated in 1900 are still listed under "All time".
  - Categories with a wallet group selected no longer offer plain Remove or the kind change for a category that is
    used in another group.
  - A transfer can be edited to swap its two wallets when one of them is archived; tags sort like categories (by code
    point).
  - Amounts and initial balances are limited to 10^13 minor units (€100,000,000,000.00), in forms and every import.
  - Account: saving only your names no longer resets the password-attempt limit, and is no longer refused while
    that limit is reached, when a password manager fills the current-password field; parallel sign-in attempts
    count against the limit.
  - Links with an id too large for the database (`/transactions?wallet=3000000000`, the CSV export, signing out a
    device) no longer end in a server error.
  - The app gives up connecting to the database after 10 seconds instead of waiting for the system's timeout.
  - `npm run db:reset -- --yes` and `scripts/reset-password.mjs` recognise the development database under any
    spelling of its URL (`postgresql://`, other credentials, extra parameters) and on any host name: database
    `expenses` on port 5433 always asks. A URL they cannot read is treated the same way.
  - `deploy/pg-major-upgrade.sh` writes its dump through a `backup` container into the backup folder (`BACKUP_DIR`),
    so it works without `sudo` for an account in the `docker` group; it needs a Compose file with the `backup`
    service.
  - Backups: a run whose clock is behind (a Raspberry Pi before time sync) no longer prunes the dump it has just
    written.
  - Statement Importer: a move left out because both statements were in one wallet counts again as a transfer once
    the statements are in different wallets; removing or re-reading one of two overlapping exports brings back the
    rows left out as "also in" that file; a remembered wallet that is no longer in your lists is not added back (the
    row asks for a choice instead of the CSV being refused on import); "Use these" re-checks paired transfers; Wise
    conversions with a zero-decimal currency are recognised; a statement that finishes while categories are being
    suggested is categorised too.
  - Transactions: opening a wallet's entries while another wallet group is selected shows that wallet in the Wallet
    filter, and the day strip uses its totals and currency instead of the group's.
  - The Add dialog's fields no longer share ids with an edit page behind it, so its labels focus its own fields.
  - "New wallet" and "Edit wallet" open as pages instead of dialogs, and a save goes to the wallet's page. As
    dialogs they made the Add dialog (N), opened over a reloaded wallet form, turn into a full page and lose what
    was typed.
  - Phones: the month links under the transactions list wrap instead of widening the page; long wallet and category
    names wrap inside their pills and page headers; a day's totals never split after a minus sign; very large
    balances and month totals stay inside their card.
  - With JavaScript on, the group switcher no longer has an invisible "Go" button that takes a Tab stop; the budget
    currency select, the group switcher and the account menu's entries have their intended size and alignment.
  - Sign-in, registration and every other form refuse a request over 1 MB ("The request is too large."); only the
    import upload on Data may be larger. Passwords can have at most 1024 characters and email addresses at most 320.
  - Opening an "All in <currency>" view of a period before 1999 no longer stops exchange rates from loading for ten
    minutes: the provider has no rates before 4 January 1999, and earlier days are no longer asked for.
  - Import: a Spendee file with a Type such as "constructor" shows "… is not supported" in the preview instead of
    failing; a backup whose wallet or category was archived at a time outside 1900–2999 shows a problem on that
    field in the preview instead of failing when the import runs; a zip that holds one `.json` file which is not a
    backup keeps the 5 MB limit.
  - A repeating entry saved with an amount above the largest the app stores (possible only before that limit) is
    paused instead of adding entries; Repeating says why, and it runs again once its amount is edited.
  - Without JavaScript: a refused save of an entry keeps the chosen type, category, wallets and date; every date
    field is a native date input, so an entry, a repeating entry, a reconcile or a rate can be given any date;
    Expense / Income / Transfer on the Add page and on an entry's edit page are links that switch the form.
  - Amounts in the Overview, wallet and Reports cards and on the wallet cards are never cut off: a long amount gets
    smaller, and a very long one wraps.
  - Long names without spaces (wallet groups, wallets, categories, your own name) no longer make Wallets, Repeating,
    Categories, Reports or Account scroll sideways on a phone; a pill whose name wraps is a rounded box with room
    around the text.
  - Changing the wallet group from the keyboard keeps focus on the group switcher; small links ("This month", "All
    of 2026" and others) and the "Paused" badge have more contrast in the light theme; empty-page messages no
    longer skip a heading level.
- Scheduled backups are now their own Compose service, `backup-scheduled`: put `COMPOSE_PROFILES=backup-scheduled`
  in `.env` and every `docker compose up -d` runs it. It dumps every 24 hours (`BACKUP_INTERVAL_HOURS`), comes back
  after a reboot without taking an extra dump, and tries a failed dump again after 10 minutes.
- Backups never dump or prune a database that has no accounts, so a new or recreated database cannot push the real
  backups out; a stop during a dump no longer leaves a `.partial` file behind; old backups that cannot be removed
  are a warning, not a failed backup.
- Upgrade note: `backup` only takes single dumps now. If you ran the schedule the old way (`BACKUP_INTERVAL_HOURS`
  with `docker compose --profile backup up -d backup`), switch to the line above, or it stops at the next restart.
- New Compose settings: `POSTGRES_VERSION` pins the exact PostgreSQL image (default `17-alpine`), `BACKUP_DIR` puts
  the dumps in another folder or on another disk, and `EXPENSES_TRACKER_PORT=127.0.0.1:3000` publishes the app on
  loopback only. With the app version pinned as well, the versions in the stack stay fixed until you change them.
- Self-hosting guide: pinning every version, Nginx Proxy Manager (works with its defaults), a monitor on
  `/api/health`, restoring without root on the host, and moving an instance (or a development database) to another
  machine.
- `deploy/pg-major-upgrade.sh` stops the scheduled backup during the upgrade and moves it to the new image.
- Fixed: `deploy/pg-major-upgrade.sh` did not go back to the old database when the new server did not start or the
  restore failed; it left the app stopped and the stack pointing at the new, empty volume. It now restores the
  previous setup after any failure, and after Ctrl-C.
- Reports has a month view: pick a month from the new period dropdown (or a month of the year chart) to see where
  the month's money went by category, how it compares with the previous month, the income by category and, with
  several wallet groups, how much each group spent.
- Several wallets can be moved into a group at once: open a group under Groups on the Wallets page and tick the
  wallets to "Move here", or tick them under "Move wallets into it" while adding a new group.
- The Statement Importer page reads ING Romania and ING Business CSV, Wise CSV and PDF and Revolut statement PDFs
  without Claude, has an "Only from" date, remembers a merchant separately for money going out and coming in, and no longer
  holds the download back when Claude is unsure: it pre-selects a flagged "best guess" instead.
- Upgrade note: migration `0007` adds tables for budgets, repeating entries and tags; it applies on the first
  request after the upgrade, as usual. Take a backup first (`docker compose run --rm backup`).
- "Today" and the current month follow each account's time zone (Account settings) instead of the server's clock,
  which is UTC in the container: default dates, "spent so far", the charts' future days. An account without a time
  zone keeps the server's date.
- Budgets: a monthly limit per expense category and an overall one, set on Categories, with progress there and in a
  Budgets card on the Overview. Measured in the budget's currency over all wallets, at each day's rate.
- Repeating entries: "Repeat" in the Add form (daily, weekly, monthly, yearly, every N, until a date) creates a rule;
  its entries are added the next time you open the app after they fall due. Rules are listed, paused, edited and
  deleted on the new Repeating page (from Transactions).
- Reports: a new yearly page with the year's totals against the previous year, a month-by-month chart, and
  category-by-month tables whose cells open the matching entries.
- Tags: free labels on expenses and income, picked or typed in the entry form, shown in the lists, filterable on
  Transactions and managed (rename, merge, delete) on Categories. The transactions CSV has a new optional `tags`
  column; Spendee labels still go into the note.
- Transactions: filter by an amount range, by several categories or several tags at once, and the search also
  matches category and tag names. "Select" switches the list to selection mode to delete many entries, move them to
  a category, or add or remove a tag ("Select all N matching" covers the whole filtered result, up to 2,000 entries
  per change; there is no undo). "Duplicate" in an open entry starts a new one from it.
- Reconcile balance, in a wallet's menu: type the real balance and the difference is recorded as one entry in a
  "Balance adjustment" category.
- A wallet's balance is now the balance at the end of today everywhere (wallet page, Wallets, Overview); entries
  dated later are shown as projected instead of being counted.
- Categories can have a colour, shown next to their name (Categories, the entry form, the transaction lists).
- The JSON backup carries budgets, repeating rules, tags and category colours. Older backups import as before.
- The app can be added to a phone's home screen (web app manifest and icons). It still needs the server: there is
  no offline mode.
- Polish: the Add dialog keeps its Add button in view on a laptop screen; the Repeating page has a breadcrumb back
  to Transactions; the export buttons sit under their descriptions; a new group's colour is chosen before Add;
  drawn chevrons and themed text selection throughout.
- Fixed in Safari: the date picker inside the Add dialog closed when changing the month. Fixed in Firefox and
  Safari: the new pill was not focused after "+ New category".
- For self-hosters building the image themselves: the Dockerfile's `NODE_IMAGE` build argument is gone (the base
  image is a literal `FROM`, so Dependabot can update it).
- Development: the browser tests also run in Firefox and WebKit; Dependabot proposes grouped updates monthly.

## 0.1.0 (2026-11-18)

The first tagged release: everything built since 2026-11-05, in short.

- Wallets in any ISO currency, expenses and income with your own categories, transfers between wallets (also
  across currencies), several users per instance.
- Import and export: a full JSON backup per account, a transactions CSV, Spendee exports (several files at once,
  transfers paired); the separate Statement Importer page turns bank statements into the CSV.
- User IDs for sign-in (email optional); password change on `/account`, which signs out the other sessions.
- Redesigned interface: Overview with month charts and a converted "All in <currency>" view (ECB rates),
  Transactions grouped by day with a month stepper, Wallets, Categories, Import & export; themed date and month
  pickers; light and dark themes.
- Wallet groups, to keep personal and business wallets apart.
- PostgreSQL instead of SQLite (no in-place upgrade: move accounts with their JSON backups).
- Docker: a prebuilt multi-arch image on ghcr.io and a download-and-run Compose file.
- Operations: an on-demand `backup` Compose service, a Postgres major-upgrade script, a warning line before
  migrations run on an existing database, a release script, a smaller image without `sharp`, signed images with
  SBOM and provenance.
- `/account` lists your signed-in devices (browser, signed in, last active) with a Sign out for each.
- New setting `TRUST_PROXY` (default off): set it to `1` behind one reverse proxy so the per-address sign-in limit
  uses the real client address; unset, `X-Forwarded-For` is no longer trusted.
- The `backup` Compose service can run on a schedule: set `BACKUP_INTERVAL_HOURS` and start it with
  `docker compose --profile backup up -d backup`.
- Each account has a time zone (taken from the browser at registration or sign-in, changeable under Account
  settings); Spendee imports are dated in it, so re-importing from another time zone finds the same duplicates.
- Archived categories and your own exchange rates survive an export: the backup carries when a category was
  archived and the rates from the Rates page, the CSV gets a `category` row for each archived category it uses, and
  the Wallets & categories file flags archived categories (the Statement Importer leaves them out). Archived wallet
  groups can be renamed and recoloured, and take no new entries, like archived wallets.
- Fixes found by the new browser tests: the time zone was lost when the first registration or sign-in attempt was
  refused; removing a used category "into a new category" after a refused first try moved its entries into another
  existing category instead; the date picker near the bottom of the screen scrolled the page instead of opening
  upwards; the wallet page scrolled sideways on phones with a long wallet name.
