# Decisions and known gaps

A running log of the choices made while building this app, why they were made, and what is knowingly missing or
unverified. `docs/SPEC.md` says *what* the app does; this file says *why*, and what it does not do.

Keep it current: when a product or design decision is made, or something is left unfinished or unchecked, add it
here in the same change. Remove a gap when it is closed (and say so in the commit). ["Next steps"](#next-steps) is
the ordered to-do list drawn from the gaps.

"Decided by" is **owner** (the project owner chose it), **planner** (chosen while planning, not explicitly
confirmed by the owner — the ones most worth a second look), or **built** (settled by the implementation where the
plan left room).

Entries date from the initial build, 2026-11-05, unless a section says otherwise. A row marked *superseded
2026-11-09 by Postgres* describes the SQLite era and is kept as history; the "Database: SQLite to PostgreSQL"
section holds what replaced it.

---

## Decisions

### Stack and architecture

| Decision | Why | Decided by |
|---|---|---|
| One Next.js app (App Router, TypeScript, Tailwind v4) for UI and server | Simplest to run and deploy: one process, one image | owner |
| *(superseded 2026-11-09 by Postgres)* SQLite in a single file, via Drizzle + better-sqlite3 | Zero setup, plenty for a personal tracker, trivial to back up | owner |
| No REST API. Server Components read through `src/server/*`; Server Actions mutate | Less code and one place for rules; nothing else consumes an API yet | planner |
| All domain rules live in the service layer; every function takes `userId` first | One enforcement point for ownership and validation, testable without HTTP | planner |
| Migrations apply automatically on first DB access | `npm run dev` and `docker compose up` work with no extra step; upgrades are just a restart | planner |
| Next.js Cache Components switched off | Every page is per-user and reads the session cookie; the feature would force `<Suspense>` around each cookie read for no benefit | built |
| *(superseded 2026-11-09 by Postgres)* Services are synchronous | better-sqlite3 is synchronous; only password hashing is async | built |
| `build` / `start` scripts set `NODE_ENV=production` inline | A globally exported `NODE_ENV=development` broke `next build` on the development machine | built |
| `images: { unoptimized: true }` | The app serves no optimised images. It was expected to drop `sharp` from the image; it did not (Next's own server trace includes it), so the Dockerfile deletes it, see Deployment | planner |

### Money, wallets, transactions

| Decision | Why | Decided by |
|---|---|---|
| Amounts are integer minor units; decimals come from the currency (JPY 0, EUR 2, KWD 3) | No floating-point drift; correct for every ISO currency | planner |
| Stored amounts are always positive; the kind gives the sign | One representation, no sign bugs | planner |
| *(superseded 2026-11-18 by the row below)* No currency conversion, except the Overview "All in <currency>" view; other pages group totals per currency | The owner asked for one figure over all wallets, on the Overview; the other pages stay exact | owner |
| The "All in <currency>" view (default, `?view=only` to turn it off) is on the Overview, the /transactions day strip and /categories, with the same switch, notes and mechanism (`convert` / `getConversion`); every other total stays per currency | One figure over all wallets was asked for on the Overview; the strip sits over a list that already mixes currencies and the category split is incomplete without the other wallets, so both read better converted. The same default everywhere means one rule to learn | planner (2026-11-18) |
| **Deliberate:** wallet pages never convert | A wallet is one currency, so there is nothing to convert; its page's figures are exact | planner (2026-11-18) |
| The month figures convert each day at that day's rate; the Overview Wallets total converts the balances of the day it shows — today for the current month at the latest rate, a past month's last day at that day's rate (`getWalletBalancesOn`; since 2026-11-25 `getDashboard`'s `balanceOn`) | A past expense is worth what it was worth that day; a balance is worth what it was worth on the day it is shown for. Before 2026-11-18 a past month showed today's balances at the latest rate, which mixed two dates | planner (2026-11-18) |
| The past-month Wallets card lists the wallets that are active now (with their balance at that month's end), not the wallets that were active then | Wallets have no history of archiving; the card's rows stay the same when stepping through months | planner (2026-11-18) |
| One `?view=` for the whole Overview, its switch next to the currency switch | The chart, the cards and the Wallets total then always agree on what they include | planner |
| The converted figures use ECB reference rates from Frankfurter (`api.frankfurter.dev`), with `EXCHANGE_RATES=false` to turn it off | Free, no API key, no account for self-hosters; a self-hoster can keep the server offline | planner |
| *(superseded 2026-11-18)* The rates were cached in memory, per process | — | planner |
| Fetched rates are stored in the database (`exchange_rates`, plus `exchange_rate_days` for every calendar day asked about) and shared by every user; the database is looked up first and only the missing days are fetched; a day is final once fetched after it ended (UTC), today is refetched after 6 h | A restart or a second container no longer refetches; past months are fetched once ever; recording the days asked about tells a weekend or holiday from a gap, so a stored range is never asked about again | planner (2026-11-18) |
| During a provider outage the most recent stored day on or before each date stands in, and the note says "rates from <date>"; the retry wait (10 min) stays in memory per process | An outage should cost precision, not the whole converted view; the date makes it visible how old the rate is. A lost wait after a restart costs one extra request | planner (2026-11-18) |
| Rates are stored as `numeric` (exact decimal, read back as a string), not `double precision` or `text` | `numeric` keeps the decimal exactly as the provider wrote it or the user typed it (a binary float cannot hold 1.0866 or 0.000087 exactly) and the database can still check `rate > 0`; `text` would lose that check. The maths converts to a JS number only to compute a figure that is then rounded to minor units, and nothing converted is stored | planner (2026-11-18) |
| Users can enter their own rate per currency ("1 KWD = 3.25 EUR from 1 Nov 2026", `/rates`); the latest one on or before a date applies; it is used **only where the provider has no rate** that day, never to override it | Frankfurter quotes about 30 currencies; an effective date keeps past months at the rate of their time. Overriding the provider was not asked for and would make two sources disagree silently | planner (2026-11-18) |
| A manual rate's base is EUR or another currency the user holds; it resolves through the provider's rate of that base (or another manual rate) on the date; without any provider table only rates against EUR resolve | Users think in the currencies they hold; EUR is the provider's base, so it always resolves, also offline | planner (2026-11-18) |
| Manual rates apply also with `EXCHANGE_RATES=false`; stored provider rates do not | "Off" means no provider; a self-hoster who keeps the server offline can still convert with rates of their own | planner (2026-11-18) |
| `/rates` is not in the main menu; it is linked from the "All in" switch ("Rates") and from a note that leaves a currency out ("Enter a rate for KWD", with `returnTo`) | It is needed rarely and only in the context of a converted view | planner (2026-11-18) |
| The rates page lists the held currencies (archived wallets included) the provider's latest stored day does not quote, plus any with own rates; with nothing quoted (off or never loaded) every held currency but EUR | What needs a rate is exactly what the provider leaves out; listing everything when nothing is known lets an offline instance convert at all | planner (2026-11-18) |
| **Deliberate: no second rate provider** | The manual rates cover the currencies Frankfurter does not quote; a second provider would need an API key or an account for most currencies and a rule for when the two disagree | planner (2026-11-18) |
| *(2026-11-18)* **Deliberate:** the provider's stored rates (`exchange_rates`, `exchange_rate_days`) are never pruned | About 30 rows per business day (some 8,000 a year), shared by every account, and needed again whenever anyone looks at a past month in a converted view; pruning would only mean fetching them again | planner |
| *(2026-11-18)* **Deliberate:** a manual rate whose base is not EUR does not resolve when there are no provider rates (switched off, or none stored), unless that base has a manual rate against EUR itself | Without the base's own rate there is nothing to convert through; inventing one is worse than leaving the currency out (the conversion note already says which currency has no rate) | planner |
| "All in EUR" (converted, default) and "EUR only" are a `?view=` link switch | The owner asked for both; links keep it working without JavaScript and in the URL like `?currency=` | planner |
| A transfer is one `transfers` row plus two transaction legs, written atomically | Each wallet's history shows its own side; legs can never drift apart | planner |
| Cross-currency transfers ask for both the amount sent and the amount received | Records what actually happened without needing a rate | planner |
| A wallet's currency cannot change after creation | Its existing amounts would silently change meaning | planner |
| A wallet with transactions can only be archived, not deleted | Deleting it would remove the other side of its transfers and change other wallets' balances | planner |
| Archived wallets are hidden from pickers and dashboard totals; an existing entry may stay on one when edited, new entries are refused | History stays intact and editable without reviving the wallet | built |
| Dates are `YYYY-MM-DD` strings with no time or time zone | An expense belongs to a calendar day; avoids day-shift bugs | planner |
| Transfer legs carry a copy of the transfer's note | So the note search on the transactions list finds transfers | built |
| (2026-11-25) "Reconcile balance" on the wallet page: the user types the wallet's actual balance (in its currency, through `parseAmount`, may be negative) and a date (default today, never later); the difference from the tracked balance at the end of that day is recorded as one entry dated that day: income when positive, an expense when negative, in a category "Balance adjustment" of that kind (created when missing), ~~note "Balance adjustment"~~ *(the note superseded 2026-11-25: the entry has none, see below)*. A zero difference records nothing and says the balance already matches | A tracked balance drifts from the real one (a forgotten coffee, a bank fee); hunting for the missing entry is slow | planner |
| (2026-11-25) Reconciling records an entry rather than changing the initial balance | An entry is visible, dated, editable and deletable and does not rewrite history; it is an ordinary entry and counts in the month's figures like any other | planner |
| (2026-11-25) Reconciling an archived wallet, or one in an archived group, is refused as for any new entry; one service (`reconcileWallet`, `userId` first) reads the balance and writes the entry in one DB transaction with the wallet row locked (`FOR UPDATE`), so two submissions cannot both add the difference | Same rule as every new entry; a double submit must not double the correction | planner |
| (2026-11-25) The interface is a panel on the wallet page opened from the ⋯ menu, with no new route; it shows live what saving will record and, after saving, a confirmation of what was added | Reconciling is occasional and belongs to one wallet | planner |
| (2026-11-25) The wallet page's big balance is now the balance at the end of today: entries dated later are left out, with a line "€… projected after the entries dated later" when they change it. It used to include every entry, under the label "Balance today" | The page already calls days after today "projected", and reconciling as of today compares with the balance at the end of today; with the old figure the page would not show the balance typed while a future-dated entry exists. *(Until the next row, /wallets and the Overview still counted every entry.)* | built |
| (2026-11-25) One definition of a wallet's balance: wherever it is shown as its current balance it is the balance at the end of the user's today (`todayInZone`, passed in by the caller, never read from the clock in a service); future-dated entries are not in it. The wallet page, the /wallets cards and the Overview's Wallets card show the same number for the same wallet; the /wallets currency totals and the Overview's converted "Total in <currency>" are sums of those numbers. Where future-dated entries change it, /wallets shows a small "€… projected after later entries" like the wallet page; the Overview card does not. A past month's Wallets card keeps the balances at that month's end. Reports, budgets and month figures (sums of entries) are unaffected | The same wallet showed two balances (the known gap of the reconcile work); the wallet page's definition is the one reconciling compares with | planner |
| (2026-11-25) The mechanism: `listWallets` / `getWallet` return a balance only when given `balanceOn` (the day to count through), as `WalletWithBalance` (`balanceMinor` through that day, `laterChangeMinor` = the net of later entries); without it the `WalletView` type has no balance field at all. `getDashboard` takes a required `balanceOn` (today, or a past month's last day), which replaced `getWalletBalancesOn`; the wallet page no longer calls `getWalletBalanceOn` (kept for the reconcile service) | A new page cannot show a balance without choosing its day: it does not compile. The later entries come as a net change, not a second balance, so the two cannot be confused or summed by mistake. The callers that only need names and currencies (pickers, the /transactions page, actions) are unchanged | built |
| (2026-11-25) Every reader of the old `balanceMinor` sorted: balance today — the /wallets cards, their currency totals, the Archived rows and "Archived groups" rows, the wallet page, the Overview's Wallets card and converted total (`convertedTotal`), `getDashboard().totalsByCurrency`; every entry regardless of date — `transactionCount` (the "N entries" label and the rule that a wallet with entries cannot be deleted). No picker and nothing in the exports carries a balance | Displays are balances "now"; deletion is about entries existing, not the amount | built |
| (2026-11-25) The "projected" hint also shows on the Archived rows of /wallets and in "Archived groups" (" · €… projected after later entries" in the row's muted line) | Those rows show a balance too; without the hint the difference from the wallet page would be unexplained there | built |
| (2026-11-25) The reconcile adjustment entry has no note: the category "Balance adjustment" names it. It used to carry the note "Balance adjustment", so its row read "Balance adjustment · Balance adjustment" | The doubled text said nothing more; the confirmation names the category, not the note | planner |
| (2026-11-25) An archived "Balance adjustment" category is used as it is and stays archived; the name is matched ignoring case, within the entry's kind only | Reconciling never fails on it and never changes the user's category settings; the entry keeps it when edited, as any entry with an archived category | built |
| (2026-11-25) The reconcile panel is open while the URL has `?reconcile=1` (the ⋯ menu item links there; Close and Escape go back to the page and return focus to the ⋯ button); the action is bound on the server and passed down | A real URL works without JavaScript, and the preview's data (every day's closing balance up to today, `listWalletClosingBalances`) is only loaded while the panel is open. A Server Action bound inside the client component hung on a no-JavaScript post in the e2e test | built |
| (2026-11-25) After saving, the panel stays open with the confirmation ("Added an expense of €12.40 on 25 Nov 2026 in “Balance adjustment”. The balance on that day is now €975.26.") and empty fields; for a date in another month than the one shown, it links to that month | The confirmation is what the brief asks for; the entry is otherwise not visible when it falls in another month | built |
| Another user's row behaves exactly like a missing row | No information leak about what exists | built |

### Accounts and sign-in

| Decision | Why | Decided by |
|---|---|---|
| Password sign-in with scrypt (originally by email; now by user ID or email, below), database-backed sessions (30 days), only a hash of the cookie token stored | No external auth provider to configure when self-hosting | planner |
| Registration is open by default, closable with `ALLOW_REGISTRATION=false` | Easy first run; an internet-facing instance can be closed once accounts exist | planner |
| `COOKIE_SECURE=auto` (secure only when the request arrived over HTTPS) | Homelabs often serve plain HTTP on the LAN; a hard-coded `Secure` cookie silently breaks sign-in there | planner |
| Login failures give one generic message; registration does say when a user ID or email is taken | Standard trade-off for open registration | built |
| Password change lives on a new `/account` page (linked from the account menu, not the main menu) and needs the current password plus the new one twice | One place for account settings that profile editing can join later; the current password guards against a borrowed, already signed-in browser | planner (2026-11-17) |
| Changing the password signs out every **other** session of that user, in the same transaction; the current one stays | The usual reason to change a password is suspecting someone else has it; keeping the current session avoids an immediate re-login | planner (2026-11-17) |
| Accounts are identified by a user ID; email, first name and surname are optional | The owner asked for it: a self-hosted tracker should not need an email address | owner |
| "User ID" is a name the user chooses (3–32 of `a–z 0–9 . _ -`, case-insensitive), not the numeric database id | Memorable, and it does not reveal how many accounts exist. **This is the planner's reading of "log in with their user id" — confirm** | planner |
| One sign-in field takes a user ID or an email; a user ID can never contain `@` | Existing email sign-ins keep working, and the two can never be confused | planner |
| Existing accounts get a user ID derived from their email's local part, and their name is split at the first space | Nobody is locked out by the upgrade, and nothing has to be entered again | planner |
| *(superseded 2026-11-09 by Postgres)* Migrations run with foreign keys switched off outside the transaction, are followed by a foreign-key check, and a copy of the database is written before pending migrations touch existing data | Making `email` nullable rebuilds the `users` table in SQLite; done naively, dropping the old table cascade-deletes every user's data | planner |
| *(superseded 2026-11-09 by Postgres)* Measured hazard: with foreign keys on, the rebuild deletes every wallet, category and session of a database with no transactions; with any transaction it fails on `transactions.wallet_id` (RESTRICT) and rolls back, so the app could not start | Found by running drizzle's migrator on populated 0000 databases (`tests/migrations.test.ts`) rather than assuming; either outcome rules out the naive path | built |
| *(superseded 2026-11-09 by Postgres)* Derived user IDs: leading `.`/`_`/`-` are dropped, the result is cut to 32, fewer than 3 characters → `user<id>`; on a collision the account with the lower id keeps the plain value; a suffixed value that hits another plain one → `user<id>`; anything beyond that fails the migration (rolled back) | The spec left "nothing valid", length and which side gets the suffix open; this always yields valid IDs and never guesses silently | built |
| Emails keep their stored case through the migration; sign-in and the duplicate check compare `lower(email)` / `lower(username)` | The spec says emails are unchanged; comparing lowercased makes a legacy mixed-case email still work and still block duplicates | built |
| *(superseded 2026-11-09 by Postgres)* `PRAGMA foreign_key_check` runs on every start, not only after migrating | Cheap at this app's size, and a dangling row is worth stopping for whenever it appears | built |
| *(superseded 2026-11-09 by Postgres)* The pre-migration copy is made with `VACUUM INTO` (synchronous, includes WAL content, writes a non-WAL file), is never overwritten (a second one gets a timestamp) and is not deleted automatically | Startup is synchronous; the copy must be self-contained and must survive a retry after a failed upgrade | built |
| Uniqueness of user ID and email is checked before hashing the password as well as inside the insert transaction | A taken user ID is reported without the scrypt delay; the second check closes the race | built |
| The dashboard greeting uses the display name (it used the first word of the name) | Spec: display name everywhere; with optional names the first word is no longer meaningful | built |
| Mobile top bar shows the display name with the user ID under it (when they differ); the sidebar shows user ID and email on separate lines; the user ID line is left out when it already is the display name | Migrated users learn their user ID from the shell; the top bar has room for two short lines | built |
| Demo seed user: user ID `demo`, email kept, first/last name "Demo" / "User"; an existing demo user is found by user ID or email and the login printed with its actual user ID | Idempotent on databases seeded before user IDs (the migration derives `demo` for it, or a suffixed one) | built |
| Profile editing on `/account` (user ID, email add/change/remove, names) with the registration rules; changing the user ID or email needs the current password, the names do not | The user ID and email are what someone signs in with, so changing them from a borrowed signed-in browser must need the password; names are cosmetic | planner (2026-11-18) |
| A profile change checks formats, then conflicts, then the password; a case-only change counts as no change | Conflicts and typos are reported without spending a password attempt; stored values are lowercased anyway | built |
| The "Signed in as" card became the Profile form (its description keeps "Signed in as <name>") | One card that shows and edits the same fields; no read-only duplicate | built |
| *(superseded 2026-11-18 by the Devices list below)* "Sign out other devices" on `/account` shows the count of other active sessions and keeps the current one; no per-device list | A list would need user agents / last-seen times the sessions table does not keep; the count and one button cover "I signed in somewhere I shouldn't have" | planner (2026-11-18) |
| **Devices list on `/account`** (was a known gap): sessions record `user_agent` (trimmed, cut to 256 characters) and `last_used_at` (migration `0006_sessions-devices`); the card lists the active sessions, the current one first with a "This device" pill, each with a label, "Signed in" and "Last active", and a "Sign out" on every other one; "Sign out other devices" stays below | Lets someone see *which* other browser is signed in and end just that one. 256 characters hold every real browser's user agent while bounding what a client can make the app store | planner (2026-11-18) |
| `last_used_at` is written at most once per 5 minutes per session: `getCurrentUser` compares the row it already read, and the UPDATE repeats the condition (`last_used_at <= now - 5 min`) | Avoids a write on every request (a page load runs several); the condition in the UPDATE makes concurrent requests write once. "Last active" is therefore up to 5 minutes stale | planner (interval), built (double check) |
| `last_used_at` is NOT NULL with default `now()`; the migration sets it to `created_at` for sessions that already existed | One less null case in the list and the throttle; for old sessions their sign-in time is the honest lower bound (unknown since), where `now()` would claim activity that may not have happened | built |
| The device label is a few ordered substring checks in `src/lib/user-agent.ts` ("Firefox on macOS"; the browser alone when the system is unknown; "Unknown browser" when the browser is), no versions, no parser dependency | The planner asked for no dependency; the order (Edge, Opera, Samsung Internet before Chrome; Chrome before Safari) is all a label needs. An iPad in desktop mode says "Macintosh" and shows as macOS | planner (no dependency), built (rules) |
| Signing out one device takes the session's numeric id, deletes it only when it belongs to the user and is not the current session, and answers "That device is no longer signed in." otherwise (also for another user's id); the Devices times show in the account's time zone (UTC when unset), en-GB 24-hour | Another user's session behaves exactly like a missing one (the service rule); the current session ends through the account menu's Sign out, so a stray click cannot sign you out here. Times are formatted on the server, so the account's zone is the only one available that is not the server's | built |
| Expired sessions: the user's are deleted whenever a session is created, plus one global `delete … where expires_at <= now()` at every sign-in | No scheduler needed; the global delete is cheap at household scale | planner (2026-11-18) |
| Account deletion needs the current password and the user ID typed out, deletes everything in one transaction children first, then clears the cookie and shows a notice on `/login` | Irreversible, so two deliberate inputs; explicit order instead of relying on cascades past `restrict` foreign keys; the page links the JSON backup first | planner (2026-11-18) |
| No email-based password reset: an administrator command `scripts/reset-password.mjs` in the image (random printed password, or `--stdin`), which also deletes the user's sessions; `/login` says to ask the administrator | Email is optional and the app sends none; the person running the container is the one who can prove anything. Plain ESM so it runs with the image's Node and `pg` alone; tested against `verifyPassword` so the hash format cannot drift | planner (2026-11-18) |
| The reset script refuses the development default database outside production (no override flag) | Same rule as `db:reset --yes`: the default dev database is the owner's real data; `make reset-password` uses `expenses_demo` | planner (2026-11-18) |
| Sign-in rate limiting in memory, per process: 5 failures per identifier (lowercased, so unknown identifiers too) or 30 per client address in a 15-minute window that starts at the first failure; refused attempts get "Too many sign-in attempts. Try again in N minutes." without a password check; a success resets the identifier only | No extra infrastructure for a single-container app; the message is the same for existing and unknown accounts. A restart clears the counts and several containers would not share them (documented) | planner (2026-11-18) |
| *(superseded 2026-11-18 by `TRUST_PROXY` below)* The client address is the first `X-Forwarded-For` hop (Next.js fills the header with the socket address when absent); without one the address limit is skipped | What the planner asked for. The first hop is client-controlled when the proxy appends (nginx's `$proxy_add_x_forwarded_for`), so the address limit can be dodged by a client that sets the header; the per-identifier limit cannot. `docs/SELF-HOSTING.md` says how to make nginx overwrite it | planner (rule), built (caveat) |
| **`TRUST_PROXY`** (was a known gap) decides which `X-Forwarded-For` hop is the client: unset / `false` (default) → none, `true` → the first hop, `N` → the Nth from the right (no address when the header is shorter). Read through `src/lib/config.ts`; both Compose files pass it, off by default | The header is client-controlled up to the hops your own proxies append; only the administrator knows how many there are. The right-most-N rule is what Express and others use, and a client cannot push a forged value past it | planner (2026-11-18) |
| With `TRUST_PROXY` unset the per-address limit is **off**, not fed from a "direct" address | Next.js gives a Server Action no socket address, and it fills `X-Forwarded-For` with the socket address only when the request has none, so a value from Next.js cannot be told from one a client sent. Ignoring the header is the only safe reading; the per-account limit (5 / 15 min) still applies. The planner allowed "unless a direct remote address is available": it never is here | planner (rule), built (no direct address in Next.js 16) |
| Unrecognised `TRUST_PROXY` values (`1.5`, `-1`, `1000`, `abc`) mean unset, silently | The safe reading of a typo is "trust nothing"; the worst case is the per-address limit staying off, as by default. N is capped at 999 only to reject nonsense | built |
| **Deliberate: sign-in rate limits stay in memory, per process** (was a known gap) | The Compose files run one app container, so a shared store (Postgres table, Redis) would add writes or a service for a deployment that does not exist. A restart clears the counts, which is also how an administrator lifts a lockout | planner (2026-11-18) |
| **Deliberate: no self-service password reset** (was a known gap) | The app sends no email, and email is optional; without a second channel a "forgot password" flow would be a way around the password. The administrator's `scripts/reset-password.mjs` covers it | planner (2026-11-18) |
| **Deliberate: a reverse proxy must preserve `Host` (or send `X-Forwarded-Host`) and accept 6 MB uploads** (was a known gap) | Both are proxy configuration the app cannot do for it; `docs/SELF-HOSTING.md` → "Behind a reverse proxy" documents them, and the app already explains a `Host` mismatch instead of a bare 500 | planner (2026-11-18) |
| The current-password checks on `/account` (password change, profile, deletion) share one per-user counter with the sign-in limits' numbers (5 / 15 min), separate from the sign-in identifier counters; only a wrong password counts | A stolen session must not be able to guess the password through `/account`; keeping it apart from the sign-in key means a lockout on `/account` does not also lock the user out of signing in | planner (limit), built (separate key) |
| Unique indexes on `lower(username)` and `lower(email)` replace the plain unique constraints (migration `0002_lower-unique-users`) | The lookups compare `lower(...)`, which the plain indexes could not serve; the expression indexes do and also make case-only duplicates impossible in the database. The race mapping keys on the new index names, exported from the schema | planner (2026-11-18) |
| A reverse proxy that drops `Host` is detected by `src/proxy.ts`, which repeats Next.js's Server Action origin check: a log line naming the fix and a 403 with a readable message (`src/app/error.tsx` shows it, or a small HTML page without JavaScript) instead of Next's bare 500 | The 500 comes from Next.js's action handler (`Invalid Server Actions request.`, "`host` header … does not match `origin` header …"); it gave a self-hoster no clue. Repeating the comparison is cheap and the Next.js check still runs after it. `serverActions.allowedOrigins` is not set; if it ever is, the proxy must honour it too | planner (ask), built (approach) |
| `src/app/error.tsx` (the first app-wide error boundary) shows "Something went wrong" + Try again for every other error; a form sent from a page opened before an update gets "This page is out of date" + Reload (WEB-17) | Needed for the host-mismatch message to be visible after a fetch action; before it, an unexpected error showed Next's default "Application error" | built |
| (2026-11-18) An account has an optional IANA time zone, `users.time_zone` (text, nullable; migration `0004_account-time-zone`), validated with `Intl`: accepted by `Intl.DateTimeFormat` and its canonical name in `Intl.supportedValuesOf("timeZone")` or `UTC`; stored canonical | Spendee's timestamps are UTC, so dating them needs a zone that does not depend on the browser doing the import. No zone database of our own: the runtime's ICU is the list. Offsets (`+02:00`) and `Etc/GMT±N` are refused because they are not in that list (a browser reporting one gets no zone stored) | planner (design), built (canonical check) |
| The zone is set automatically: the register and login forms post a hidden `timeZone` (filled after hydration; absent without JavaScript). Registration stores it; a successful sign-in stores it only when the account has none; an invalid or absent value leaves it NULL, silently | Nobody has to find a setting for the common case, and a sign-in from a laptop abroad never overwrites a zone that was chosen or adopted earlier. A failed sign-in changes nothing | planner |
| `/account`'s Profile card has a "Time zone" native select: "Not set (use this browser's)" first, then every zone in `<optgroup>`s by region ("UTC" under "Other", last); changing it needs no password; the list comes from the server as a prop | A native select is keyboard-, screen-reader- and mobile-friendly and type-to-search works in it; ~420 options grouped by region are manageable. Computed on the server because browsers' `Intl` zone lists differ, which would break hydration. A time zone is not an identity change, so no password | planner (select), built (server-side list) |
| `updateProfile`'s `timeZone` is the one profile field where *omitted* means "unchanged" (`""` / null clear it) | Other callers and older forms that do not send it must not clear it | built |
| *(superseded 2026-11-25 by the per-account "today" rows below)* "Today" stays the server's date everywhere; the account's time zone is used only by the Spendee import | Out of scope for this change. A per-account "today" (default dates, the current month) is a possible follow-up | planner |
| **Fix (2026-11-18, found by the e2e suite): the hidden `timeZone` field on `/login` and `/register` keeps the browser's zone after a refused submit** | It was written into the DOM after hydration, and React writes an uncontrolled input's `defaultValue` again on every re-render, so a failed first attempt emptied it and the account was created (or signed in) without a zone. It is now state passed as `defaultValue` | built |
| (2026-11-25) "Today" is the date in the account's time zone everywhere a signed-in user sees it (default dates, the current month, day N, Today / Yesterday labels, the picker's today, projected days, export file names); without a zone, or with one the runtime does not know, the server's local date as before | The Docker image runs in UTC, so east of UTC an entry added after local midnight defaulted to yesterday and the month flipped late (the reverse west of UTC). The account already has a zone | planner |
| (2026-11-25) One pure function, `todayInZone(timeZone, now?)` in `src/lib/dates.ts` (`Intl`, no new dependency), with the server-local fallback; `CurrentUser` carries `timeZone` (read in the session query, no extra query) and request code calls `todayInZone(user.timeZone)` | One obvious way to get the user's today, testable without a clock or a database | planner |
| (2026-11-25) Services take today from the caller on request paths; client components get it from the server, never from a clock during render | A service defaulting to the server's date would silently undo the zone; a client clock is in the browser's zone and breaks hydration | planner |
| (2026-11-25) The service parameters are **required**, not defaulted: `getDashboard` needs `month`, `getMonthInsights` / `getWalletMonth` need `today`, `monthDayN(month, today)`, and the `list-params.ts` helpers need `thisMonth`; the tests pass a fixed date | A default only tests used would still let a new page call forget it, and the tests become independent of the day they run on | built |
| (2026-11-25) Client components take today as a **prop** from the page that renders them (`DatePicker` / `CalendarPanel` `today`, `MonthGrid` `thisMonth`, which `MonthSwitcher` fills from its `maxMonth`), not from a context in the `(app)` layout | A layout is not re-rendered on soft navigation, so a tab left open over midnight would keep yesterday in a layout context while the pages moved on; every caller already had today or the current month at hand. `getCurrentUser` turns a stored zone the runtime does not know into null, so the fallback is decided in one place (`todayInZone` also catches an unknown zone) | built |
| (2026-11-25) Left on the server's clock on purpose: the demo seed (`seedDemoData`, run from scripts, dates relative to the server's today). The exchange-rate provider's day logic (`getDailyRates`, `getProviderCurrencies`) goes by the UTC date, not the user's (by the server's own zone until 2026-12-24, CALC-15) | The seed has no user zone to use. Rate days are the provider's (business days, final once fetched after the day ended); a user ahead of UTC just sees the latest stored rate for their today, as for any day not yet published | built |
| (2026-11-25) The Time zone hint on `/account` now says what the zone does ("Sets your “today” … and dates imported Spendee entries …"); the e2e seed dates entries in the seeded account's zone (`todayISO()` in `e2e/support/seed.ts` is `todayInZone("Europe/Berlin")`), and an e2e test checks the Add form's default date for a UTC+14 and a UTC−11 account | The old hint named only the import. The seed used the Playwright process's date, which in CI (UTC) is not the app's date for a Berlin account for an hour or two each night | built |

### Categories

| Decision | Why | Decided by |
|---|---|---|
| Categories are per user, seeded with eight defaults that get no special treatment | The owner wanted the defaults as a starting point and full control afterwards | owner |
| Removing a category that has transactions moves them to a chosen replacement of the same kind, then deletes it | Chosen over archiving, blocking, or asking each time: the category is truly gone and there is no hidden state (archiving was added next to it on 2026-11-18, see below) | owner |
| Names are unique per user and kind ignoring case, enforced in the service | Avoids "food" next to "Food" without a schema migration | planner |
| *(superseded 2026-11-18)* A category's kind (expense / income) is fixed at creation | Changing it would invalidate its transactions | planner |
| All categories of a kind may be removed; the transaction form then shows an empty state | "Add or remove as they wish"; no artificial minimum | planner |
| Rename and the replacement picker are inline, with no modal library | Works at phone width, keyboard-usable, no new dependency | built |
| **Fix (2026-11-18, found by the e2e suite): the "Remove, moving its entries to" form is keyed on each action result** | React resets a form after its action; the reset put the controlled replacement select's DOM back on its first category while React still held "A new … category" and showed the name field, so a corrected second submit moved the entries into that first category instead of creating the named one. Remounting the form per result (the codebase's pattern for selects after a failed action) shows the choice again | built |

Added 2026-11-18 (closing the category gaps):

| Decision | Why | Decided by |
|---|---|---|
| A category's kind can be switched expense ↔ income only while no transaction uses it; with transactions the change is refused with the reason | Switching a used category would silently flip the sign of its entries; an unused one is just a mis-filed name | planner |
| The kind change locks the category row (`FOR UPDATE`) and `createTransaction` reads it `FOR SHARE` | Without it an entry could be filed between the usage check and the switch, leaving an expense under an income category (no constraint ties the two kinds) | built |
| The kind change is a one-click "Make it an income category" button with no confirm, under the rename form | Nothing is lost and it is undone the same way; a kind select would suggest it is always possible | built |
| Categories can be archived (`archived_at`, migration `0003_categories-archive`), alongside removal | The owner's original "no hidden state" choice still holds for removal; archiving is the way to stop using a category without moving its history | planner |
| Archived categories behave like archived wallets: out of the entry form's pickers and no new entries (service-enforced), but an entry that already has one keeps it, shown as "Name (archived)" | One rule for both kinds of archive; an edit must never silently change an entry's category | planner |
| `listCategories` leaves archived categories out by default (`includeArchived` opt-in), as `listWallets`; `listCategoriesWithUsage`, `getCategory` and both exports include them | Pickers are the common caller; history, reports and exports must keep everything | built |
| Archived categories are listed after the add row of their kind's card, under "Archived · N", and still count in the spending split | The page stays one list per kind; a month's spending in an archived category is still spending | built |
| Archive / Unarchive have no confirm | One click undoes it and nothing is lost | built |
| An archived category is not offered, nor accepted, as a removal's replacement | Moving entries into it would be new activity on an archived category | built |
| Removing a used category can move its entries to a new category named in the removal form (create + move + delete in one DB transaction); the new name wins if both a name and an existing replacement are sent | Removes the dead end of the only category of its kind; the form only ever sends one of them | planner |
| The new replacement may not reuse the removed category's own name (ignoring case) | It is created before the old one is deleted; renaming is the way to keep the name | built |
| The backup carries `archived` per category (always written, optional on read, version stays 1); an import restores it on categories it creates and treats existing archived categories like archived wallets (new entries are a problem, duplicates skip) | Same contract as archived wallets; old backups keep importing (as active) | planner |
| The "Top category" (Overview insight card) is ranked in JS by one function, `pickTopCategory` (amount, then the lower-cased name by UTF-16 code units, then id), in both the per-currency and the converted view | The SQL `lower()` order depends on the database collation and `localeCompare` on the locale, so the two views could name different categories on a tie | planner |
| *(2026-11-18)* Every category list is ordered in one place, in JS: `sortCategories` / `compareCategoryNames` (`src/lib/category-order.ts`: expense first, active before archived, then the name lower-cased compared by code point, then id); the services sort after the query, and `pickTopCategory`, the spending split and the dashboard's per-category list break ties with the same name rule | Chosen over `COLLATE "C"` on `lower(name)`: Postgres' `lower()` itself depends on the database's ctype for non-ASCII letters, so only JS gives the same order on every instance (and PGlite); category lists are small. Not `localeCompare` either (runtime- and locale-dependent) | planner |
| *(2026-11-18)* After a kind change the row's new card announces it and takes the focus (its heading at once, then the row's button once the refreshed list has it), told by the old card through a window event | The two cards are separate components; focus left on the old card's heading pointed at a list the row was no longer in | planner |

### Budgets and category colours

| Decision | Why | Decided by |
|---|---|---|
| (2026-11-25) A budget is one amount for every month, with no history; a past month is compared with the current amount | Simple to set and to read; a history of amounts is a feature nobody asked for yet | planner |
| (2026-11-25) Budgets are for expense categories only, plus one optional overall budget; the currency is one the user holds a wallet in (archived wallets included); the typed amount goes through `parseAmount(value, currency)` | Income has no "limit"; a currency without a wallet would be a typo | planner |
| (2026-11-25) Progress is always in the budget's own currency over every wallet, each day's spending converted at that day's rate as in the "All in" views (a currency without a rate left out and named); it ignores the page's currency and "All in / only" switches | A budget means one figure; it must not change when the user flips a view switch | planner |
| (2026-11-25) Budgets are account-wide: with a wallet group selected their progress is not shown, one line says they cover all groups | Showing a group's spending against an account-wide limit would be wrong; a per-group budget is a known gap | planner |
| (2026-11-25) Removing a category removes its budget (FK cascade, said in the removal confirmation); transfers never count | A budget of a category that no longer exists means nothing | planner |
| (2026-11-25) Archiving a category keeps its budget, and its row still shows the meter; the budget can still be changed | Archiving is undone with one click and loses nothing elsewhere either; an archived category can still have entries that month | built |
| (2026-11-25) Switching an expense category to income removes its budget in the same DB transaction (`budgetRemoved`), and the row says so before the click and in the success message | The kind change is only possible while nothing uses the category, so nothing worth keeping is lost; refusing the change instead would add a step for no gain | built |
| (2026-11-25) The overall budget is the first row of the expense card ("Overall budget · all spending"), and a category's budget is set in the row's existing editor, under the rename / colour form | The brief asked for the existing inline editor; one place for everything about a category | built |
| (2026-11-25) The meter: "€120.00 of €300.00", "€180.00 left" / "€20.00 over" (danger colour), a neutral fill (`--muted-foreground`, `--danger` once over) and, for the current month, a tick at day N ÷ days with "40% spent · day 10 of 30" under it. The bar is `aria-hidden`; the text says the same | The tick against the fill answers "am I ahead of the month?" without a second colour; a green "on track" fill would read as income | built |
| (2026-11-25) Over means above the limit; reaching it exactly says "Limit reached"; the percentage is rounded down | "100% spent" should not show while there is still a cent left | built |
| (2026-11-25) The Overview's Budgets card sits between the four insight cards and Wallets / Latest: the overall budget and the three category budgets with the largest share spent (ties in the category order), with a link to /categories ("All budgets (N more)" when some are not shown) | Leaves the existing four cards as they were; "closest to or over the limit" = largest share | built |
| (2026-11-25) `getMonthBudgets` takes `convert` from the page: the page's own conversion when it has one (Overview, /categories in "All in"), else `getConversion` for the month when the user holds more than one currency | One conversion per request, no network call for a single-currency account; services never read the clock | built |
| (2026-11-25) Backup: optional `budgets[]` (`category` by name, absent for overall) and an optional `color` per category, version 1. Import only adds: a missing budget is created, an existing one kept (notice `budgets-kept` when it differs); a colour only on categories the import creates. The budget currency need not be held | The contract of the manual rates and groups ("import adds, never changes"); a budget does not depend on a wallet | planner |
| (2026-11-25) A category can have a colour from the wallet-group palette (`GROUP_COLORS`), picked in the row editor (the shared `ColorChoice`, now in `src/components/ui`, with 44px targets for categories; the group forms keep their 32px) and shown as a round dot before the name on /categories, in the entry form's category pills and in the Overview's Budgets card. Not on transaction rows | Another change was touching the transaction rows at the same time; the picker and the dots are where categories are chosen and managed | planner |
| (2026-11-25) The spending split keeps its rank ramp; a category's own colour is never used in the split. The row's ramp swatch is now a small square (as in the split's legend) and the category colour a round dot, so the two never read as the same thing | The palette has a red and an amber that sit next to the ramp's terracotta and orange: used in the split they would be confused with another category's ramp step, and a split of six arbitrary colours would lose the "largest = strongest" reading | built |
| (2026-11-25) The rename form became "name + colour + Save": the success message is "Renamed to …" when the name changed, else "Saved …" | One form per row keeps the editor short; the old "Rename" label no longer fit | built |

### Import and export

| Decision | Why | Decided by |
|---|---|---|
| Scope is data portability (backup, moving instances, spreadsheets), not arbitrary bank statements | "Import/export" was read this way; bank formats need column mapping, a much larger feature | planner |
| Two own formats: a lossless JSON backup and a one-row-per-entry transactions CSV | The backup moves a whole account; the CSV is for spreadsheets | planner |
| Import only ever adds; it never deletes or overwrites | An import can never destroy data, so it is safe to try | planner |
| Wallets match on name + currency, categories on kind + name, ignoring case; missing ones are created | Lets a file land in an existing account without duplicating its structure | planner |
| Duplicates are skipped as a multiset (3 in the file, 1 already there → 2 added) | Re-importing a file adds nothing, yet genuinely repeated purchases are kept | planner |
| Preview first, then confirm; any problem blocks the whole import; the write is one DB transaction | No half-imported files; the user sees exactly what will happen | planner |
| Limits of 5 MB and 50,000 rows; the Server Action body limit is raised to 6 MB app-wide | Generous for personal data while bounding untrusted input; the limit cannot be set per route | planner / built |
| An import never adds a new entry to an already-archived wallet; a backup may restore a wallet as archived with its history | Matches what the services allow; a restore is not new activity | built |
| Two wallets with the same name and currency: a backup keeps them apart; a CSV sends rows to the active one (or the oldest) | A CSV has nothing but the name to go on | built |
| Text cells starting with `=`, `+`, `-`, `@` are prefixed with `'` on export and restored on import | Prevents spreadsheet formula injection while keeping the round trip exact | planner |
| CSV import accepts `;` / `,` / tab, decimal commas, and `YYYY-MM-DD` or `DD.MM.YYYY`; slashed dates are rejected | Tolerates what spreadsheets save; slashes are ambiguous between day-first and month-first | planner |
| Other apps' exports are built-in provider formats (one module each), not a manual conversion step and not a column-mapping screen | A converter helps one person once; a built-in format helps every self-hoster. Column mapping is deferred until more providers are needed | owner |
| The app's own CSV rules are not loosened to fit a provider | Keeps the native export → import round trip exact | planner |
| Spendee: amounts with more decimals than the currency are rounded half away from zero, with a notice | Spendee exports converted foreign purchases with up to 7 decimals; rejecting them would block the file | owner |
| Spendee: the time of day is dropped; name columns are ignored; a sign that contradicts the type, a zero amount, or any type other than expense/income is a blocking problem | The app stores dates only; anything ambiguous is reported rather than guessed | planner |
| Several files can be selected and are imported as one all-or-nothing import | Spendee's current export is one file per wallet, and a transfer's two rows live in different files | owner |
| Spendee transfers are rebuilt by pairing an outgoing and an incoming row: different wallet, same note, within 10 seconds, same amount when the currency is the same | That is how the owner's real export writes them (24 of 24 paired uniquely, at most 2 seconds apart); anything ambiguous is reported, not guessed | planner |
| An unpaired Spendee transfer row blocks the import by default, with an opt-in to import such rows as income / expense in a `Transfer` category | Usually it means a wallet's file was left out; the opt-in avoids a dead end when the other wallet no longer exists | planner |
| Spendee timestamps that carry a UTC offset are converted to the importing browser's time zone to pick the date | Spendee exports UTC; taking the UTC date would put late-evening entries on the wrong day (and sometimes the wrong month) | planner |
| (2026-11-18) The Spendee import dates timestamps in **the account's time zone** when it has one, else the browser's (as before), else UTC; the time-zone notice says which zone and where it came from ("your account's time zone, …" / "this browser's time zone, … (set one in Account settings …)" / "UTC (…)") | Closes the "re-import from another zone" gap: with an account zone the dates no longer depend on the browser, so the same files re-imported from anywhere are all duplicates. The account's zone is read by `previewImport` / `runImport` themselves, not passed by the action, so the preview and the write cannot disagree | planner |
| Spendee labels are appended to the note | The app has no labels; this keeps the information and makes it searchable instead of dropping it silently. *(2026-11-25: kept so after tags were added, deliberately; see "Tags")* | planner |
| A backup cannot be combined with other files in one import | Its wallets are identified by position in the file, which cannot be merged with other sources | planner |
| `previewImport` / `runImport` take either one file's text (as before) or a list of `{ name, text }`; the existing tests were left unchanged | No mechanical migration of ~60 call sites; one file and a one-element list behave the same | built |
| Spendee transfers are paired on the `Note` cell without labels; the transfer gets the outgoing row's labels, or the incoming row's when the outgoing has none | Labels are per row in Spendee and may differ between the two sides; pairing should not fail over them | built |
| Two candidates at the same distance are only paired when the competing rows are identical (wallet, amount, time, note) — then the result is the same either way; otherwise every row of that group is one blocking problem, which the unpaired option does not cover | "Never guess", without failing on genuinely repeated transfers | built |
| Timestamps without an offset (older dialect) are still used for pairing, read as written; a bare date counts as midnight; `Z` and fractional seconds are accepted | One rule for both dialects; the older export never had transfer rows | built |
| Spendee notices (time zone, labels, rounding, unpaired rows) are counted over the whole selection, not per file; the time-zone notice also says how many entries changed day | Eight near-identical per-file notices would bury the information | built |
| A file selected twice is detected by identical text and listed as "same as …"; a backup in a selection with other files is refused before any file is parsed | Cheap and exact; parsing the rest would only add noise to a refusal | built |
| Toggling the unpaired-transfers option re-runs the preview at once; choosing other files resets it to off | The option changes what is imported, so the preview must always match it | built |
| (2026-11-18) Spendee dates stay in the browser's time zone; taking "the date as written in the file" was built and reverted | Investigated: Spendee writes every time as `+00:00`, so the file has no local zone and "as written" means the UTC date: an entry made just after local midnight east of UTC (the owner is in one) would land on the previous day. Determinism across browsers is not worth that; the real fix is a per-account time zone (built the same day, see the row above) | planner (finding: built) |
| The native CSV carries wallet details as **wallet rows** (`type` = `wallet`; `amount` = initial balance, `group`, `archived` date) plus two optional columns `group` and `archived`, rather than per-row initial-balance columns | A wallet's details are said once, not repeated on every entry; old files (no new columns, no wallet rows) import unchanged; the Statement Importer's CSV needs no change. An older app rejects a file with wallet rows ("not a type") — accepted | planner (design: built) |
| A CSV `group` cell names the group of the row's `wallet` (not `to_wallet`); the receiving wallet's group comes from its own rows or wallet row | One group per wallet, one column; transfers into a new wallet usually also have a wallet row in an export | built |
| Wallet rows and `group` cells only apply to wallets the import creates; an existing wallet is never changed (its wallet row is ignored, silently) | "Import adds, never changes" | built |
| A second, different group for one wallet, or a second wallet row for it, is a problem; across the files of one selection the first file's details win and a disagreeing file is a problem | Never guess which one is meant | built |
| The CSV export writes wallet rows for every wallet the rows use, and for every wallet in scope (unused ones too) when no filter other than wallet / group is set; same-named wallets of one currency share one row with their initial balances summed (all of them in the scope, whether or not this file's rows use them), archived only when all are | A filtered export should still restore its wallets correctly; the CSV merges same-named wallets, so the sum keeps the merged balance right, also over the exports of several months | built |
| The CSV `archived` cell is a date (`YYYY-MM-DD`, exported from the UTC date), imported as 00:00 UTC; the backup carries the full `archivedAt` timestamp (optional; older files archive as of the import) | A date survives a spreadsheet; the backup stays lossless | built |
| The context export carries each wallet's `group` (optional in its schema, version stays 1) | Companion tools can group wallets; old readers ignore the field | planner |
| A Spendee transfer row with its own problem suppresses the "unpaired" problem of a row that could have been its partner (opposite direction, other wallet, same note, ≤ 10 s, same amount in one currency; unknown fields match); one broken row covers at most one leftover | One mistake, one problem. Hiding a genuine "unpaired" behind a broken row is harmless: the import is blocked anyway and the next preview shows it | built |
| After a quoting error the CSV reader drops that record and resyncs on the next physical line (after the broken quote's line); a broken header still stops the file | Shows every problem in one preview; a resync can misread a few lines after a quote that was meant to span lines, but those lines are reported too, never imported silently | built |
| Zip uploads are unpacked in the Server Action with `fflate` (new dependency, MIT, pure JS); zips are recognised by content; unpacked size counts towards the 5 MB, checked on the declared sizes before inflating | Spendee users can upload one archive; the declared-size check refuses zip bombs without inflating them | planner (library: built) |
| An oversized upload is answered by `src/proxy.ts` (only `/data` Server Action POSTs, by `Content-Length`) with a `text/plain` 413 carrying the app's message, which the Next.js client turns into an Error the panel shows | Next.js refuses an over-limit body before the action runs, and its refusal reaches the browser as a generic error; this is the one place the app can speak first. Requests without `Content-Length` still get Next's generic refusal | built |
| The preview/confirmation mismatch is reported by the panel comparing the confirmed counts with the preview it showed, not by sending the preview to the server | Purely informational and the panel already has both; the server still never trusts the preview | built |
| The importing guide is a user doc, `docs/IMPORTING.md`, linked from /data's "What can be imported" (to GitHub, since the app serves no docs) and from the README | The SPEC is a build contract, not something to send a user to | planner |
| **Deliberate:** no in-app bank-statement / column-mapping importer | The Statement Importer artifact (`docs/STATEMENT-IMPORTER.md`) turns statements into the native CSV; an in-app mapper is a much larger feature | planner |
| **Deliberate:** Spendee variants that have not been seen (other locales or date formats, transfers to a wallet outside Spendee, the older single-file export with transfers) are not supported specially | No sample files exist; guessing their shape would add rules nobody can test. Unknown shapes are reported as problems, never guessed | planner |
| *(2026-11-18)* The CSV gets a `category` row type (name in `category`, a new optional `kind` column, `archived` = date); the export writes one per archived category its rows use; an import applies it only to categories it creates (an unused described category is created too) | Mirrors the wallet rows: a CSV round trip keeps a category archived (and when), old files import unchanged, "import adds, never changes". A `kind` column was preferred to overloading `type` (`expense-category`) or another cell; active categories need no row, so ordinary exports barely change | planner |
| *(2026-11-18)* The backup carries `archivedAt` per archived category (optional, version stays 1) and restores it, as for wallets; two categories merged by case keep the later date | The import used to archive restored categories as of the import | planner |
| *(2026-11-18)* The backup carries the user's manual exchange rates (`manualRates: [{ currency, base, effectiveDate, rate }]`, rate as the stored decimal string; optional, version stays 1); an import adds those the account lacks by currency + date and keeps an existing one (a notice when it differs); the currencies need not be held | Restoring onto another instance no longer loses them; additive like everything else; a rate for a since-deleted wallet's currency is harmless and must not make the account's own backup unimportable | planner |
| *(2026-11-18)* The context export flags archived categories (`archived`, optional in its schema, version stays 1), and the Statement Importer leaves them out (counted in its preview, like archived wallets) | The importer could suggest an archived category, which the CSV import then refuses | planner |
| *(2026-11-18)* An import treats an existing wallet of an archived group as archived (new rows are a problem naming the group; duplicates skip); a wallet the import creates is never so treated, even in an existing archived group | Same rule as the entry services; a created wallet's rows are a restore, as for wallets created archived | planner |

### Statement importer (claude.ai Artifact)

| Decision | Why | Decided by |
|---|---|---|
| Bank statements are turned into the app's CSV by a separate claude.ai Artifact page, not by the app itself | The owner asked for an artifact; it keeps the model calls on the viewer's own Claude account and off the self-hosted server | owner |
| Extraction and category suggestions use Haiku (`claude-haiku-5-5`) through the Artifact `sample` capability | The owner asked for Haiku; the task is extraction and classification, where the quick tier is enough | owner |
| Remembered choices live in the Artifact's per-user private `db` storage, keyed by statement account signature and by a normalised merchant key; nothing from a statement is stored | Memory must survive visits and stay private; statements are personal data | planner |
| A category rule is pre-selected after one confirmation and applied silently after two | "Remember once you guide it once or twice", with a glance at the first repeat as a safety net | owner / planner |
| Rules are applied before Haiku is asked; Haiku only sees rows without a rule, with existing rules as examples | Cheaper and deterministic: the model cannot override what the user already decided | planner |
| Mirror rows of the same transfer across two statements are paired automatically (same amount and currency, opposite direction, different wallets, within 3 days) and one side is excluded | The app's transfer import creates both legs itself | planner |
| Output is the app's native transactions CSV, downloaded by the viewer and imported at /data by hand | The Artifact cannot reach a self-hosted server; the app's duplicate skipping makes overlapping statements safe | planner |
| Memory lives at `data/users/<id>/config`, `…/memory/accounts/a-<hash>` and `…/memory/rules/m-<key>`; db rules lock the root (`owner`) and open `data/users/{self}` at `interact` | The planned `data/users/<id>/accounts/<sig>` is a collection path (odd segment count); nothing shared is ever needed, so nobody may write outside their own subtree | built |
| The account signature is stored only as a 53-bit hash, with a label of bank name + last four characters | Remembering a wallet per account must not put the account number in the store | built |
| Merchant key: accents folded, apostrophes dropped, other non-letters become spaces, first three words; the db id escapes non a–z characters | `McDonald's` and `UBER *TRIP` / `UBER*TRIP` should match; db path segments only allow a small character set | built |
| A rule gains at most one confirmation per page visit; a different choice resets it to 1 | Five LIDL rows accepted at once are one decision, not five; the user's change always wins | built |
| Exporting counts as accepting the rows still marked "remembered once"; suggested rows only become memory when accepted | The user kept a choice they made before; an unreviewed model guess should not turn into a silent rule | built |
| A rule applies only to rows of its direction (expense → out, income → in; transfers remember their direction) | A refund from a shop must not inherit the shop's expense category | built |
| The wallet picker on a statement lists only wallets in the statement's currency; "New wallet…" fixes the currency | The CSV carries amounts in the wallet's currency and there is no conversion | built |
| Rows can only be expense or transfer (out) and income or transfer (in) | The app has no negative expenses; a refund is income | built |
| Category and transfer wallet share one table column | Keeps the table narrower; a row needs one or the other | built |
| Categorisation waits until every statement is read, then asks once per merchant + direction | One call for the whole batch, and the same merchant is never asked twice | built |
| *(2026-12-01)* The published page and the repository file were merged (the page had gained the ING / Wise / Revolut readers, "Only from" and cross-currency pairing in another conversation; the file had the archived-categories change), and the repository file is the source again | Republishing either copy would have lost the other's work | owner (ask), planner |
| *(2026-12-01)* A merchant has one rule **per direction** (ids `m-<key>_out` / `_in`; older `m-<key>` documents are still read) | On the owner's history a person who both pays and is paid kept only the commoner side; per direction covered about 8 points more of new rows. Supersedes "one rule, applied only to its direction" | owner (ask), planner |
| *(2026-12-01)* Claude always proposes a category: below 0.5 confidence it is a **"best guess"**, pre-selected and exported but flagged; only a row with no category at all holds the download back | The owner wants to drop statements in and get a file without choosing categories by hand; a flagged guess is easier to fix later than a blocked export | owner (ask), planner |
| *(2026-12-01)* Exporting a suggestion Claude gave ≥ 0.8 confidence remembers it (one confirmation); lower ones and best guesses are remembered only when accepted. Supersedes "suggested rows only become memory when accepted" | Same wish; the rule still shows as "remembered once" on its first repeat, so a wrong one gets a glance before it goes silent | owner (ask), planner |
| *(2026-12-01)* Rules imported from a memory file are stored 300 to a document (`memory/packs/p-<nnn>`), overlaid by the page's own one-document rules | The owner's history gives ~1 800 rules: one write each is minutes of queued writes that the store may refuse for rate, and the page listens to the whole rules collection | planner |
| *(2026-12-01)* A Wise PDF (read by Claude) is identified by the balance id in its file name, like the Wise CSV | The owner drops PDFs: every one asked for its wallet again, and a jar's PDF prints the same IBAN as its balance, so the extracted number would have sent a joint jar and a personal balance to one wallet | owner (report), planner |
| *(2026-12-01)* A move between two accounts kept as one wallet is left out on both sides, recognised by the account holder's name on one of the rows | The owner's "Personal Acc €" is Wise + Revolut: a top-up from one to the other showed as an income and an expense that Claude (rightly) would not categorise, which held the download back. Amount and date alone would also swallow the rent paid the same day, hence the holder's name | owner (ask), planner |
| *(2026-12-01)* The review table has fixed column widths (a `<colgroup>`); the description takes what is left | A long wallet name in a transfer's select, or a long "left out" reason, widened the category column and pushed the status chip and Accept out of the frame | planner (found on the owner's run) |
| *(2026-12-01)* Wise PDF statements are read by the page itself, like the CSV | The owner exports PDFs. Claude's reading of the same PDF differed between runs (one run missed a jar move, which left its other side blocking the download) and took minutes for twelve files; the layout is regular and every line carries the running balance, so the reader can check itself | owner (report), planner |
| *(2026-12-01)* When a row looks like a move between the owner's own accounts and nothing paired it, Claude is asked for the list's transfer category as a best guess rather than no category | A one-sided own-account move (the other account's statement was not dropped) used to block the download; the owner's history books these under a "Transfer" category | owner (ask), planner |
| *(2026-12-01)* When Claude names a category the list does not have for a row's direction, the row gets the list's "Other" of that kind as a best guess | Haiku answered an expense category for a refund coming in; the answer was unusable and the row held the download back | planner (found on the owner's run) |
| *(2026-12-01)* The examples in the categorisation prompt are the most confirmed merchants of each category in turn, up to 150 | The owner's "Drinks" means bars; Claude put a coffee place there because the 100 most recent rules said nothing about that category | owner (report), planner |
| *(2026-12-01)* The owner's memory was seeded from the ledger history: every line of the old statements, read by the page's own readers, matched to the ledger entry it became (same wallet, amount, within 3 days), and each merchant + direction given its commonest category. The owner's own entries and the ones the earlier reconciliation categorised from them count together (silent at ≥ 75 % agreement, ≥ 2 entries and at least one of the owner's own; else "remembered once"; under 50 % no rule; on a time split the silent ones were right 91 % of the time); entries the reconciliation filed under a fallback "Other" / "Refund" are ignored, and so are one-letter keys. The scripts were one-off and are not in the repository | The owner asked for categories from history instead of choosing them; no real data may enter the repository | owner (ask), planner |
| *(2026-12-01)* Money the owner's company (Rocket Jump) pays into a personal wallet is income, not a transfer, in a category of its own, "Rocket Jump". It was added to the importer's list (the tracker creates it at the first import that carries it), and the owner's memory was changed to match: `ROCKET JUMP SRL` and `S.C. Rocket Jump S.R.L.` coming in are remembered in it; `WISE EUROPE` coming in is "remembered once" in it (60 of its 83 history rows are such payments, the rest are the company moving money between its own accounts); the transfer rule for `WISE PAYMENTS LTD` coming in is gone (2 payments against 3 company moves), so Claude is asked | The owner's decisions: income, and not "Dividend", which also holds cashback and asset payouts, because they want to filter on what the business paid them ("Business" holds payments from people). Their Spendee history has these as transfers from a Rocket Jump wallet (92 of them), which is what the seeded rules had copied | owner |
| *(2026-12-01)* The category is "Eating Out", the name in the tracker; "Food & Drink" was its name in Spendee. The owner's history files (the `transactions_*.csv` of both ledger exports) were renamed in the category column, so the history and the importer's CSV land in one category | The owner's decision; the seeded rules already assumed the rename | owner |
| *(2026-12-01)* The 92 transfers from a Rocket Jump wallet into a personal wallet in the owner's history (`export-2`) were converted in the files: the personal side is income in "Rocket Jump", the company side an expense in "Owner payout" (a name the planner chose), each with "(was a transfer from / to …)" at the end of its note. Re-imported with the app's importer into a fresh `expenses_scratch_import` together with November: every wallet ends on the same balance as before, with 92 fewer transfers and 184 more entries | The owner asked for it, so that a filter on the category shows what the business paid them from 2021 on and not only what is imported from now | owner (ask), planner |
| Splitting a pair blocks it from re-forming until the user picks the transfer wallet on one of its rows | "Not a transfer" must stick when pairing re-runs, but a deliberate transfer should still find its mirror | built |
| A manual transfer to a wallet in another currency asks for the other side's amount | The app requires both amounts for cross-currency transfers | built |
| pdf.js 3.11.174 (cdnjs) runs with its "fake worker" on the main thread; scanned pages are rendered with `intent: "print"` | Artifact frames cannot start a Worker from a CDN script; display rendering waits on `requestAnimationFrame`, which never fires in a hidden tab | built |
| A text file that is not valid UTF-8 is decoded as Windows-1250 | Romanian banks export in that code page; UTF-8 files are unaffected | built |
| `prompt_too_large` on a text piece splits it and asks again; nothing else is retried by the page | The split is a different, smaller request, which is what the error asks for | built |
| The tracker's "Wallets & categories" export is a separate small file (`GET /api/export/context`) rather than reusing the backup | The artifact only needs names, currencies and kinds; handing a claude.ai page the full history to get them is more than it needs | owner / planner |
| The context file lists wallets and categories in creation order, like the backup, with archived wallets included and flagged | One rule for both exports; the reader decides what to drop (the artifact leaves archived wallets out) | built |
| "Copy" on /data starts the clipboard write inside the click with a `ClipboardItem` whose text is the pending fetch, then falls back to `writeText`, then to a selected read-only text box | Safari drops the click's permission across an `await fetch`; the text box always works | built |
| The artifact refuses a context file whose `version` is not 1, but reads any tracker JSON with `wallets[]` and `categories[]` as a backup (as before) | A newer context format may change meaning; the backup reader only ever looked at those two lists | built |
| The artifact's config document keeps a `loaded` note `{ source, loadedAt, wallets, categories }` and the panel's status line shows the counts as loaded, not the current list lengths | "Loaded N … from …, date" should stay true after the user types or removes an entry | built |
| The artifact's preview also names the current wallets and categories the file lacks, which "Use these" removes | "Replaces the lists" is otherwise a silent deletion of entries typed by hand | built |
| Wallet and category names read from files or memory must be strings (a number is no longer turned into a name) | Defensive shape checks asked for by the plan; nothing the tracker or the page writes uses numbers there | built |
| `tools/**` is excluded from eslint | The artifact is plain browser JS outside the Next.js app; its contract is checked by the harness and by `tests/statement-importer-csv.test.ts` | built |
| *(2026-11-18)* The artifact skips a category with `archived: true` in the tracker file (context or backup) and counts it in the preview ("N archived categories left out.") | The smallest change: the same rule it already had for archived wallets; older files without the flag read as before | planner |

### Database: SQLite to PostgreSQL

Decided 2026-11-09.

| Decision | Why | Decided by |
|---|---|---|
| The app supports **PostgreSQL only**; SQLite support is removed, not kept alongside | One database to build, test and document; the app is meant to be hosted for a household, where a real server is normal; keeping two dialects would double every query and migration | owner |
| **Deliberate: no migration of existing SQLite data** (no in-place upgrade; also listed as a known gap until 2026-11-18): no importer, no converter. An old instance's way across is each account's JSON backup export from the old version, imported into the new one (wallets, categories, transactions and transfers come over; the account itself and its password do not) | The owner has no instance worth converting and wanted a fresh start; the backup format already round-trips an account's data | owner |
| Tests run on **PGlite** (Postgres compiled to WASM, in process), not on a real server | `npm test` and CI keep needing no Docker and no database service, and the tests still run Postgres SQL and constraints | owner |
| Driver is **node-postgres** (`pg`, a `Pool` of 10) with `drizzle-orm/node-postgres`; the `DB` type is Drizzle's generic `PgDatabase`, so PGlite instances fit it too | The standard driver, pure JavaScript (no native module, so the image needs no per-platform steps) | planner |
| All services are **async**, and `getDb()` is a **memoized promise** on `globalThis` that connects and migrates once; a failed attempt clears it so the next call retries | Postgres drivers are asynchronous; sharing one promise stops concurrent first requests from migrating twice, and `globalThis` survives dev hot reload | planner |
| Money columns are **`bigint` in `mode: "number"`** | SQLite integers were 64-bit; `integer` in Postgres is 32-bit and would cap amounts (a 0-decimal currency reaches it quickly). Aggregates (`sum` returns numeric, `count` bigint) are mapped to `number` | planner |
| Timestamps are **`timestamptz`** (`mode: "date"`, `created_at` defaults to `now()`); calendar dates stay **`text`** `YYYY-MM-DD` | Real instants need a time zone; a calendar date is not an instant, and string compare semantics are what the code and the tests already rely on | planner |
| One fresh `0000` Postgres migration replaced the three SQLite ones | With no data to carry, a clean schema is simpler than translating table rebuilds that only existed for SQLite's limits | planner |
| The Compose files run **`postgres:17-alpine`**, pinned to a major | A major bump needs a dump and restore; a floating tag would break the volume on pull | planner |
| **Deliberate:** the default database password is `expenses` (`POSTGRES_PASSWORD` overrides it) because the database port is **not published**; anyone who publishes it must set a password (was a known gap until 2026-11-18) | `docker compose up -d` with no `.env` has to keep working; the database is reachable only from the Compose network. Documented as "set `POSTGRES_PASSWORD` in `.env`" | planner |
| Development uses Postgres in Docker (`compose.dev.yaml`, `npm run db:up`); `npm run dev` is on database `expenses` (the owner's real data), the demo on `expenses_demo` | Same safety split as the SQLite files had (`app.db` / `demo.db`); the reset's `--yes` rule now guards `DEFAULT_DEV_DATABASE_URL` | planner |

### Deployment

| Decision | Why | Decided by |
|---|---|---|
| Docker is the deployment target; no dependency on Vercel or any hosted platform | The owner runs a homelab and wants anyone to be able to self-host | owner |
| *(superseded 2026-11-09 by Postgres)* Image on `node:24-bookworm-slim`, three stages, runs as the non-root `node` user (uid 1000), data on a `/data` volume | glibc base so the native SQLite module's prebuilt binaries work on amd64 and arm64; least privilege | planner |
| *(superseded 2026-11-09 by Postgres)* `npm ci --ignore-scripts` in the image | The slim image has no compiler toolchain, and the native module ships prebuilt Linux binaries | built |
| Health check uses Node's `fetch` against `/api/health` | No curl or wget needed in the image | built |
| The nginx example in `docs/SELF-HOSTING.md` passes `Host $http_host`, not `$host` (2026-11-18) | Checked behind a real nginx: `$host` drops the port, so on any port but 80 / 443 the browser's `Origin` (`host:port`) never matches and every form gets the "Request refused" 403. `$http_host` is what the browser sent, port included, and works on the default ports too | built (ops verification) |
| All runtime configuration is environment variables | Standard for containers; nothing to bake into the image | planner |
| A prebuilt multi-arch image on GitHub Container Registry, published by GitHub Actions, is the default way to deploy; building from source stays supported | "It should be easy to deploy with docker": downloading one Compose file beats cloning and a several-minute build, and arm64 users (Raspberry Pi) get an image without building on the device. GHCR needs no extra account or secret (`GITHUB_TOKEN`) | owner asked for an easier Docker deploy; registry chosen by planner |
| `latest` follows `main`; releases come from `vX.Y.Z` tags | The owner deploys `main`; self-hosters who want control pin `EXPENSES_TRACKER_VERSION`. Tags are cut with `make release` (below) | planner |
| arm64 is built under QEMU on one runner, not on a native arm64 runner | Works for private and public repositories alike; slower (the `next build` under emulation), but only CI time | planner |
| `deploy/compose.yaml` is configured from `.env`, not edited, and shares the project name `expenses-tracker` | Upgrading can re-download the file without losing settings; moving between source build and prebuilt keeps the same volume | planner |
| **Deliberate: CI only on GitHub, images only on GHCR** (no other CI, no Docker Hub mirror) | GitHub Actions and GHCR need no extra account or secret (`GITHUB_TOKEN`); a second CI or registry would be more to keep working for no current user. A fork can add a mirror (`EXPENSES_TRACKER_IMAGE` already points Compose elsewhere) | planner (2026-11-18) |
| Published images carry BuildKit SBOM and provenance attestations (`sbom: true`, `provenance: mode=max`) and a keyless cosign signature (GitHub OIDC, `id-token: write`); pull-request builds have neither | Keyless signing needs no key to store or rotate and is one step; the SBOM and provenance come from BuildKit for free. On pull requests nothing is pushed, so there is nowhere to keep them | planner (2026-11-18) |
| `sharp` (and `@img/*`, `detect-libc`, `semver`, which only it uses) is deleted from `.next/standalone/node_modules` in the Dockerfile's build stage, not excluded in `next.config.ts` | `outputFileTracingExcludes` was tried: it applies to route traces, while sharp comes from Next's own `next-server.js.nft.json`, so it had no effect. The image's `/app` went from 45 MB to 26 MB and the server starts and migrates without it. A non-Docker standalone build still carries it (documented as safe to delete) | built (2026-11-18) |
| `npm run build` / `start` go through a small `scripts/next-production.mjs` that sets `NODE_ENV=production` and runs `next`, instead of `cross-env` | Works in Windows `cmd` with no new dependency. The dev-only scripts with an inline `DATABASE_URL` (`dev:demo`, `demo:reset`) were left as they are at first; now they use `scripts/with-demo-db.mjs` (below) | planner (2026-11-18) |
| `dev:demo` and `demo:reset` run each step through `node scripts/with-demo-db.mjs <command…>` (was a known gap), which sets `DATABASE_URL` to `expenses_demo` and replaces an inherited one; the only override, `DEMO_DATABASE_URL`, is refused unless its database is `expenses_demo` | Runs in Windows `cmd` like `next-production.mjs`, and keeps the guarantee that the demo scripts can never reach `expenses`: no environment, exported or not, can point them elsewhere. The override exists for a dev Postgres on another host or port. `tests/ops.test.ts` checks that no npm script sets a variable inline | planner (wrapper), built (override) |
| *(superseded 2026-12-02 by `backup-scheduled` below)* **Backups can be scheduled by the `backup` service itself** (was a known gap): `BACKUP_INTERVAL_HOURS` unset → one-shot as before; set (1–999) → dump, prune, sleep in a loop, started with `docker compose --profile backup up -d backup`. A failed dump is logged and retried next interval; SIGTERM stops it at once | No extra image or cron sidecar; the same script as the one-shot run. Supersedes the "not a scheduler" part of the on-demand backup row. Retrying instead of exiting keeps one bad night from ending the schedule | planner (2026-11-18) |
| *(superseded 2026-12-02 by `backup-scheduled` below)* The scheduled backup keeps `restart: "no"`, so a reboot or Docker restart ends the loop until `up -d backup` is run again; documented, with host cron as the alternative | One service serves both modes: with `unless-stopped`, a `--profile backup up` without the interval would back up, exit, restart and back up again without end. A second service or a restart-policy variable was more than the gap asked for | built |
| **Backups are an on-demand Compose service**, `backup` under its own profile (`docker compose run --rm backup`), writing `pg_dump -Fc` files to a bind-mounted `./backups` and keeping the newest `BACKUP_KEEP` (default 10); not a scheduler and not a step the app runs | A dump needs a `pg_dump` of the server's major, which the app image does not have; a sidecar with cron would be one more always-on container for what the host's cron does with one line. A bind-mounted folder is where people look for files to copy off the machine. Retention only prunes `expenses-*.dump`, so dumps written for other reasons stay | owner asked for a backup before upgrades; planner (form) (2026-11-18) |
| The backup files are written by the container's root user (mode 600) rather than a configurable uid | A dump holds every account, password hashes included, so readable only by root is the safe default; a uid setting would also need the folder pre-created with that owner. On Docker Desktop they belong to the user anyway | planner (2026-11-18) |
| **The schedule is its own service, `backup-scheduled` (2026-12-02)**: the same definition as `backup` through a YAML anchor, with `restart: unless-stopped`, its own profile and `BACKUP_INTERVAL_HOURS: ${BACKUP_INTERVAL_HOURS:-24}`. `backup` gets no interval any more and always takes one dump | The owner's homelab deploys a stack with nothing but `docker compose up -d` and reboots unattended; the old loop had to be started by hand (`--profile backup up -d backup`) after every boot. `COMPOSE_PROFILES=backup-scheduled` in `.env` makes a plain `up` start it. A restart-policy variable on the one service was rejected again: set without an interval it would dump, exit and restart without end, pruning the kept dumps away in seconds; a service that always has an interval cannot. It also ends the trap where `run --rm backup` looped once the interval was in `.env` | owner (asked for a deployment that fits the homelab), planner (form) |
| **Changed behaviour, accepted:** `BACKUP_INTERVAL_HOURS` with `docker compose --profile backup up -d backup` now takes one dump and exits | Keeping the loop in `backup` too would have kept two ways to schedule and the `run --rm backup` trap. The loop was two weeks old and its only known user is the owner; `CHANGELOG.md` carries the upgrade note | planner (2026-12-02) |
| The scheduled service waits for `pg_isready` (60 tries, 2 s apart) before each dump, and keeps no time of day | After a reboot Docker starts the containers together and does not apply `depends_on`, so the first dump after every boot would fail. The timer counts from the previous dump; host cron with the one-shot service remains for fixed times | built (2026-12-02) |
| **A restart takes no extra dump, and a database with no accounts is never dumped or pruned** (review of 2026-12-02): at start the scheduled service sleeps until the newest dump is as old as the interval; both services skip a database whose `users` table is empty or missing, and the scheduled one looks again in an hour | Pruning is by count, so a dump per start let restarts push real backups out, and the worst case was the one backups are for: the volume is lost, the stack comes up empty, and a few `up -d` cycles replace every good dump with an empty one. "No accounts" is the cheapest test that cannot be wrong about real data; a database that cannot be reached is a failure, not an empty one | review finding, planner (rule) |
| A failed scheduled dump is tried again after 10 minutes, and after the 6th failure in a row the interval is waited | Waiting the whole interval (up to 999 h) after one failure left a slow start after a power cut without a backup for a day. Six tries cover an hour; after that it is a real fault and a retry every 10 minutes would only fill the log | review finding, planner (numbers) |
| The scheduled service never exits on a bad setting: an invalid `BACKUP_INTERVAL_HOURS` means 24, an invalid `BACKUP_KEEP` means prune nothing, each with a warning; the one-shot service still refuses a bad `BACKUP_KEEP` | `restart: unless-stopped` turned the old `exit 1` into an endless restart with no backups. Falling back keeps the backups running, and "prune nothing" is the direction that cannot delete a file by mistake | review finding, planner (rule) |
| `pg_dump` runs in the background of the script with a `TERM` trap that ends it and removes its `.partial`; unfinished files left by a kill are removed once an hour old, not at once | The trap used to fire only after `pg_dump` returned and then exited before the rename, leaving a file nothing pruned. The hour is there because both services share the folder: a one-shot run must not remove the file the scheduled one is writing | review finding, built |
| `pg-major-upgrade.sh` installs its recovery before it stops anything, and tolerates a scheduled-backup container that has gone | The stop of the scheduled backup sat between stopping the app and the `ERR` trap, so a failed `docker stop` left the app down with no recovery | review finding, built |
| **The upgrade script's recovery is an `EXIT` trap behind an `armed` flag, not an `ERR` trap** (second review, 2026-12-02) | Under `set -e` a failing command inside a function (`dc`, `psql_db`, `up_all`) or a subshell exits without running an `ERR` trap, so a new server that did not come up, a failed restore or a failed final start left the override pointing `db` at the new empty volume with the app stopped: the next `docker compose up -d` would have started the app on the wrong database. This was so since the script was written; it never rolled back those cases. `set -E` would run the trap inside every failing subshell as well, and `\|\| fail` on each call is easy to forget on the next edit; the `EXIT` trap runs once, in the main shell, and also on Ctrl-C | review finding, built |
| Pruning never decides a backup's result; a file that cannot be removed is a warning | `backup_once` ended with the prune, so on a folder that allows creating but not deleting (an append-only share) a written dump counted as failed and the scheduled service wrote a new full dump every 10 minutes | review finding, built |
| The unfinished dump is named `<final name>.<container hostname>.partial`; a failed rename removes it | `backup` and `backup-scheduled` share the folder and named the file by the second only, so two runs starting in the same second wrote one file. The final name stays `expenses-<time>.dump`: the second rename replaces the first with another complete dump of the same second | review finding, built |
| A dump made by hand for a move is named `moved-<date>.dump` in the guide, and with `docker-compose.yml` `BACKUP_DIR` stays at `./backups` or outside the clone | `expenses-<date>.dump` matched the prune pattern and sorted as the oldest, so the scheduled backup removed the very file the move started from. Only `backups` is in `.gitignore` and `.dockerignore`, so another folder in a clone puts the dumps into the build context | review finding |
| **Not done from the review:** an override written by the older `pg-major-upgrade.sh` (before `backup-scheduled`) is not refreshed, so on such an instance the scheduled backup would stay on the old major | The owner said the deployment is a fresh install and no backward compatibility is needed (2026-12-02). An instance in that state adds `backup-scheduled: image: postgres:<major>-alpine` to its override file by hand | owner |
| The guide calls `17.12-alpine` a pin of the PostgreSQL version, not of the image, and names `17.12-alpine3.24` and a digest for stricter pins | The official image rebuilds a version's `-alpine` tag when the Alpine base moves; the earlier text promised that nothing changes | review finding |
| **`POSTGRES_VERSION`** (default `17-alpine`) is the image tag of `db` and both backup services, in both Compose files | A deployment that pins every image exactly (the homelab's rule: no floating tags, not even a bare major) had to edit the file, which is what "configured from `.env`, not edited" is there to avoid. The objection of 2026-11-18 was to a variable in the volume's *name*; a tag has no such failure. After `pg-major-upgrade.sh` the override's literal image wins, and the script says so | planner (2026-12-02) |
| **`BACKUP_DIR`** (default `./backups`) is the host folder of the dumps | Dumps on the database's own disk do not survive that disk; a variable puts them on another one without editing the file. `pg-major-upgrade.sh` writes its own dump there too, through a `backup` container (since 2026-12-09; before that it wrote to `./backups` from the host shell) | planner (2026-12-02) |
| Listing and restoring dumps is also documented through the backup service (`docker compose run --rm --entrypoint pg_restore backup …`) | The dumps stay root's, mode 600. An operator without root on the Docker host (the homelab's containers are run by an unprivileged user) cannot read them from the shell; the service has the folder mounted and the connection settings in its environment | planner (2026-12-02) |
| **Deliberate: no `container_name`, no variable for a bind-mounted data folder, no health check tuning** in the Compose files | A fixed container name breaks a second instance (`-p`), and `name: expenses-tracker` already makes the names predictable. A named volume is covered by the dumps. The 5-second `pg_isready` probe was suspected of writing container state to disk on every run (the homelab counts SSD writes); Docker 28's `daemon/health.go` keeps probe results in memory (`CommitInMemory`), so it was left alone | planner (2026-12-02) |
| Before migrating, the app logs the pending migrations, as a `console.warn` `[db] WARNING: ...` when the database already has migrations; it does not refuse to start without a backup | The app cannot tell whether a backup was taken; refusing would block every first start after `docker compose pull`. The line makes the step visible in `docker compose logs`, and the upgrade docs put the backup before the pull | planner (2026-11-18) |
| **A Postgres major upgrade is `deploy/pg-major-upgrade.sh`**: fresh verified dump, a Compose override file (`compose.override.yaml` / `docker-compose.override.yml`) putting `db` and `backup` on the new image and a **new** volume `pg-data-<major>`, restore, row counts compared; the old volume is never touched and any failure starts the old setup again | Compose loads the override by itself, so the shipped Compose files stay as they are and a re-downloaded `deploy/compose.yaml` keeps working. Making the image and the volume name variables in the Compose files was considered and rejected: a volume `name:` built from `${COMPOSE_PROJECT_NAME}` works on current Compose, but a Compose that does not provide that variable would silently open an empty `_pg-data` volume. `PGDATA=/var/lib/postgresql/data` is set in the override because the 18+ images default to another path. Bash only (self-hosters run Linux; Windows users have WSL) | planner (2026-11-18) |
| **Releases: `make release VERSION=X.Y.Z`** runs `scripts/release.mjs`: on a clean `main` equal to `origin/main`, `X.Y.Z` newer than the last tag, checks passing; bumps `package.json`, moves `CHANGELOG.md`'s "Unreleased" into the release (or the commit subjects since the last tag when it is empty), commits, tags; pushes only with `PUSH=1` (atomic push of `main` and the tag); `DRY_RUN=1` changes nothing | A script so that the tag, the version and the changelog cannot drift apart; Node, so it also runs on Windows without `make`. Equal to `origin/main` (not just "not behind") so the tag always lands on a commit that is on `main` upstream. No pre-release versions: the semver image tags would make `X.Y` follow them | owner asked for a release process; planner (rules) (2026-11-18) |
| `CHANGELOG.md` was seeded with one short "Unreleased" summary of everything built so far, not one entry per past commit | There were no releases to attach entries to; the first `make release` turns the summary into that release's section | planner (2026-11-18) |
| In development, the machine's own LAN addresses (plus `ALLOWED_DEV_ORIGINS`) may load the dev server's scripts | Next.js allows only `localhost` by default; opened at a LAN address the app rendered but nothing client-side worked (the owner hit this: "Preview import" could not be pressed). Development only — production builds are unaffected | planner |
| **Installable on a phone's home screen (2026-11-25)**: a web app manifest (`src/app/manifest.ts`, "Expenses", `display: standalone`, `start_url` `/`), 192 / 512 px icons plus a maskable 512, a 180 px `apple-touch-icon`, the Apple web-app meta tags; `themeColor` for light and dark was already there | The app is used on phones (the Add dialog is a bottom sheet) but opened from a home screen as a plain bookmark with a screenshot icon and browser chrome | planner |
| **Deliberate: no service worker and no offline mode (2026-11-25)** | Every page is per-user data rendered on the server from the session cookie; a cached page would be another user's or a stale balance, and offline entry would need a sync and conflict story. A manifest alone is enough to install (Chromium no longer requires a service worker) | planner |
| The icons are committed PNGs in `public/` (`public/icons/`, `public/apple-touch-icon.png`), rendered from the brand mark by `scripts/generate-icons.mjs` with Playwright's Chromium (already a devDependency); not `icon.tsx` / `ImageResponse` routes | Static files need nothing at runtime and cannot break in the image (no `sharp`, which the Dockerfile deletes, and no build-time rendering step). The manifest route is static (`○` in the build output). The cost: the PNGs must be regenerated by hand when the brand mark changes (`docs/DEVELOPMENT.md`) | built |
| Icon design: "any" icons are the rounded accent tile with transparent corners, as in the app; the maskable and apple-touch icons are full-bleed accent (opaque) with the same glyph proportions as `BrandMark` (16/28 of the tile). Light-theme colours (`#BC522C`, white glyph) in both schemes | Launchers cut maskable icons to their own shape and iOS rounds the apple-touch icon and fills transparency with black, so those two must be square and opaque. At 57% of the tile the glyph's corners sit at ~29% from the centre, inside the maskable 40% safe circle. Home-screen icons cannot follow the colour scheme reliably | built |
| iOS standalone: `apple-mobile-web-app-status-bar-style` is `default`, and the viewport has no `viewport-fit=cover`; the top bar was left as it is | With `default` the page starts below the status bar, and without `viewport-fit=cover` the safe-area insets are zero (iOS letterboxes landscape), so nothing sits under the notch or the home indicator; the Add button and the bottom sheet already use `max(…, env(safe-area-inset-bottom))`. `black-translucent` / `cover` would need `env(safe-area-inset-top)` padding on the sticky top bar; not worth it for a few pixels of colour | built |
| The manifest's `theme_color` is Sand's `--surface` (`#FFFCF7`, the top bar) and `background_color` Sand's `--background` (`#F4EFE7`, the launch screen) | A manifest has one colour each; the per-scheme `<meta name="theme-color">` tags (Sand / Graphite surface) take over once a page loads. A dark-mode phone sees a light launch screen for a moment | built |
| **Dependency updates: Dependabot (`.github/dependabot.yml`, 2026-11-25), monthly and grouped**: npm in two groups (`next-react`: `next`, `eslint-config-next`, `react`, `react-dom` and their types, majors included; `minor-and-patch`: everything else), other majors one PR each, a 7-day cooldown on npm; GitHub Actions in one group; the Dockerfile's base image | Quiet enough for a one-person project; `next` and `eslint-config-next` are pinned to the same exact version and must move in one PR. Each PR runs the Docker image and E2E workflows | planner |
| `@types/node` majors are ignored by Dependabot | The types follow the Node major the app runs on (`node:26` in the Dockerfile and both workflows), which is changed by hand together | built |
| **Node 26 (2026-12-24)**: the Dockerfile, both workflows' `node-version` and `@types/node` moved from 24 together, on Dependabot's Docker PR | Node 26 has been the active LTS since 2026-10-28; Node 24 is in maintenance. `engines` is `>=22.12` (not Next's own minimum, 20.9): the build `require()`s packages that are ES modules only (`@tailwindcss/node` → `magic-string`), which Node does since 22.12, so older versions failed with `ERR_REQUIRE_ESM` (HOST-4) | built |
| The Dockerfile's `ARG NODE_IMAGE` + `FROM ${NODE_IMAGE}` became a literal `FROM node:<major>-bookworm-slim AS base` stage the other stages start from | Dependabot's Docker parser does not resolve build arguments, so it would never have seen the image. Nothing used the argument (no workflow or doc passed `--build-arg NODE_IMAGE`). The floating major tag stays: rebuilds pick up Node and Debian patches, so Dependabot only proposes a new Node major; an odd (non-LTS) one is closed, which makes Dependabot skip that version. The workflows' `node-version` is not bumped by Dependabot and moves with it by hand | built |

### Development tools and documentation

Added 2026-11-08.

| Decision | Why | Decided by |
|---|---|---|
| **Deliberate: `db:reset` is development-only.** It refuses with `NODE_ENV=production` and is not in the Docker image | A reset is one typo away from losing every account; on a deployed instance "start over" is a backup and `docker compose down -v`, which says plainly what goes | planner (2026-11-18, was a known gap) |
| The development Postgres listens on host port **5433** (`127.0.0.1:5433`, still 5432 inside the container); `DEFAULT_DEV_DATABASE_URL`, the npm scripts and `drizzle.config.ts` follow | The owner runs billy alongside, whose dev Postgres publishes 5432; both have to run at the same time (2026-11-17). Deployment is unaffected: there the database is reached as `db:5432` on the Compose network | owner |
| A `Makefile` of short aliases (`make dev`, `make check`, `make test FILE=… NAME=…`, …) over the npm scripts, modelled on the owner's other project (billy); `make dev` uses the demo database, the real one only via `make dev-real` | The owner asked for less typing when testing; the npm scripts stay the source of truth, so nothing works only through make (2026-11-17) | owner (ask), planner (targets) |
| The two ways to run the dev server are named for what they are: `make demo` (`expenses_demo`) and `make personal` (the owner's own data in `expenses`); `make dev` / `make dev-real` stay as aliases | The owner asked for a demo version and a personal one to test with their own data; `dev-real` did not say that (2026-12-01) | owner (ask) |
| *(superseded 2026-11-09 by Postgres)* `npm run db:reset -- --demo \| --clean` deletes every row (keeping the file and the migrations table) instead of deleting the database file | A running dev server holds the file open and keeps working; migrations are not re-run | planner |
| *(superseded 2026-11-09 by Postgres)* The reset writes `<file>.before-reset-<YYYYMMDD-HHMMSS>.bak` of a non-empty database first (`--no-backup` skips it) and refuses with `NODE_ENV=production` | A reset is one typo away from losing real data; the command is a development tool | planner |
| *(superseded 2026-11-09 by Postgres)* **`--yes` is honoured only with an explicit `DATABASE_URL` on the command; the default `data/app.db` always asks, and the answer must be the word `reset`** (not `y`). No terminal and no usable `--yes` → refuse | An agent wiped the developer's real database through a broken shell chain: a failed step before the command left `DATABASE_URL` unset, so the default file became the target. A `--yes` that reaches the default file by accident must not be able to wipe it | planner |
| The dev server prints `[demo] Sign in with user ID demo / password demo-password (if unchanged)` once, when it opens the database and a `demo` user exists; never in production. The seed and reset print the same line | The demo login was only in the README; this puts it where the developer is looking. The database opens lazily, so the line appears on the first request rather than at boot | planner (line), built (timing) |
| *(superseded 2026-11-09 by Postgres)* Demo mode runs on its own file: `npm run dev:demo` seeds `data/demo.db` if needed and serves it; `npm run demo:reset` restores it without a prompt (`--yes` is allowed because `DATABASE_URL` is set inside the script) | Demo mode runs on its own file so it can never replace real data | planner |
| README cut to a five-minute path (run, debug, scripts, compose quick start, env vars, pointers); long-form operations moved to `docs/SELF-HOSTING.md` | The README had grown to 368 lines, mostly operations detail most readers never need | planner |
| In "Run it" and "Debugging", every command is its own one-line `bash` code block with the explanation in a sentence above, no trailing `# comments` | The owner reads the README in an app that puts a Run button on each single-line block; multi-line blocks with comments render badly there. This took the README to about 170 lines instead of the ~120 aimed for | owner (format), built (length) |
| The README has a short "Development" section with the everyday `make` commands (dev, check, test, test-e2e, watch, demo-reset, down), one-line blocks; everything else stays in `docs/DEVELOPMENT.md` | The owner wants them runnable straight from the README (2026-11-17); this relaxes the earlier "no dev commands in the README" rule for these only | owner |
| The env var table lives only in `docs/SELF-HOSTING.md` → Settings; the README links to it *(corrected 2026-12-09: this row named the README, where the table was before the README became a landing page)* | One table cannot drift from another | built |
| The user-facing import details (Spendee pairing, time zones, labels, rounding, limits) are no longer repeated in the README; it links to `docs/SPEC.md` → Import / export, which already held every one of them | Avoids a third copy; the nginx upload-limit note moved to the reverse-proxy section of `docs/SELF-HOSTING.md` | built |
| **End-to-end browser tests (2026-11-18): Playwright, Chromium only, against a production build (`.next/standalone/server.js`) on a throwaway Postgres** (`compose.e2e.yaml`, port 5434, tmpfs, torn down after every run; CI: a service container, `.github/workflows/e2e.yml`). Seeding calls the services in the test process, one user per test; `EXCHANGE_RATES=false`; desktop 1280px + phone 375px projects; any console error fails a test | The "Not verified" list had grown to mostly UI behaviour only a real browser shows (focus, popover placement, form resets, overflow). A production build is what self-hosters run (dev mode differs: StrictMode double effects, no minification). Chromium only keeps CI fast and the install small; Safari / Firefox and real touch / screen readers stay manual. The e2e database is never the dev one: the config refuses a name without `e2e` and port 5433. *(Extended 2026-11-25 to Firefox and WebKit, next row.)* | planner (ask), built |
| **The e2e suite in Firefox and WebKit too (2026-11-25)**: projects `desktop-firefox` and `desktop-webkit` (the desktop tests at 1280px) and `phone-webkit` (the phone tests at 375px with touch, the nearest Playwright has to iOS Safari); `desktop` and `phone` stay Chromium under their old names. No Firefox phone project: Playwright's Firefox does not support `isMobile`. CI installs all three browsers (`--with-deps`) and runs every project | Headless Chromium alone had left Safari and Firefox unchecked. A test that has to tell the layouts apart reads the viewport width (the app's own `sm` breakpoint), not the project name. In WebKit the `consoleErrors` fixture ignores one message: "Fetch API cannot load …?_rsc=… due to access control checks.", WebKit's rejection of a Next.js link prefetch that a `page.goto` cancels while the old page is still alive (Chromium and Firefox stay silent; soft navigations between pages logged none, checked with a throwaway probe test). Only that same-origin `_rsc` form is ignored, and only in WebKit. `e2e/wallets.spec.ts` reads the group names through the region found by its heading: in Playwright 1.65's Firefox a multi-element query under a region located by its accessible name makes the next query crash the content process (SIGSEGV), also on a one-section static page, so it is the test tool, not the app | planner (ask), built |
| README reduced to a landing page (2026-11-10): what the app is, the Docker quick start, a self-hosting pointer and links. "Run it", "Debugging", "Scripts" and "Layout" moved unchanged to `docs/DEVELOPMENT.md`; the import/export, statement importer and accounts paragraphs were dropped because `docs/SPEC.md`, `docs/STATEMENT-IMPORTER.md` and `docs/SELF-HOSTING.md` already hold them. Supersedes the "five-minute path" README above; the one-line `bash` block rule now applies to `docs/DEVELOPMENT.md` | The owner found the README had too many commands and wants only a quick Docker start, a short description and the self-hosting pointer there | owner |

### Interface

| Decision | Why | Decided by |
|---|---|---|
| ~~Sidebar on desktop, bottom tab bar on mobile~~ (superseded by the redesign's top menu, built in step 1) | Thumb-reachable on phones | planner |
| ~~The mobile bottom bar stops at five entries; "Import & export" lives in the top bar~~ (superseded, as above) | Five entries are already tight at 375px | built |
| Archive and delete are on each wallet's own page, not in the wallet list | Keeps destructive actions one step away from a casual tap | built |
| The currency picker is a native `<select>` with common currencies first | Works everywhere with no dependency; typing a code jumps to it | built |
| Transactions: ‹ › beside the Month chip, month links under the list, `[` / `]` keys; next is not capped; "This month" link + `T` key back to the present | The popover hid the stepper. `T` as in calendar apps ("today"); the link shows only away from the current month, as on the Overview. Keys `[` / `]` rather than arrows: arrow keys move focus in listboxes and grids and scroll the page. Next is not capped because future-dated entries exist | owner |
| Deleting uses the browser's native confirmation dialog | No modal library | built |
| Date and month pickers are hand-built (`DatePicker`, `MonthGrid`, `Popover` in `components/ui`, pure helpers in `lib/calendar.ts`) instead of a picker library | The native `<input type="date">` looks different in every browser and clashes with the theme; the project has no UI dependencies, and the pickers need little: one popover, two grids, the theme tokens | planner |
| `DatePicker` is a button plus a hidden `YYYY-MM-DD` input, not a typed text field | Forms post exactly what the native input posted, so no action, schema or service changed, and there is no date-parsing of typed text. The cost is that a date cannot be typed, so the grid is fully keyboard-operable instead (arrows, Home/End, PageUp/PageDown, Shift+PageUp/PageDown, Enter/Space, Escape) | planner |
| The trigger button carries `role="combobox"` (with `aria-haspopup="dialog"`) | A plain `button` role does not support `aria-invalid` / `aria-required` (eslint's jsx-a11y flags it); a select-only combobox does, and its text is read as its value, so `<Field>` errors attach the same way as for `<Input>` | built |
| Calendar weeks start on Monday; dates show en-GB ("5 Nov 2026", "Thursday 5 November 2026") | The app formats every date en-GB already; no locale setting exists to follow | planner |
| An empty optional `DatePicker` (`allowEmpty`, the transaction filters — that form was replaced by the chip row in redesign step 4; `allowEmpty` is kept) renders no hidden input | The filter form is a GET `next/form`; an empty field would otherwise add `from=` to the URL. `parseListParams` would ignore it anyway, so the "N active" count and the Export CSV link are unaffected either way | built |
| The dashboard month label opens a month picker; "This month" appears only away from the current month | Going back a year took twelve clicks; the ‹ › links stay plain links so they work without JS | planner |
| Popovers have no portal; they sit under their trigger and shift sideways to stay inside the viewport | Small and enough for these two uses; no horizontal scroll at 375px | built |
| /transactions redirects a URL with any empty query value (`?q=`, `?wallet=`) to the same list's clean URL (`hasEmptyParams` → `listHref`) | The no-JS search and filter forms post every field; normalising on the server keeps one URL per view without scripts, and the forms need no special-casing | planner (2026-11-18) |
| Without JavaScript the /transactions filters are a `<noscript>` GET form of native selects (Month · Wallet · Type · Category, "Apply"); the popover chips are hidden then (`data-needs-js`), the Month chip and its ‹ › links stay | Keeps the JS chips exactly as they are; one small form instead of a second set of disclosures. The month select offers next month, the current one, the 24 before it (plus an older month in view) and All time; choosing applies to the month and drops a selected day or range | planner (2026-11-18) |
| Day-strip bars as links tile their row (no grid gap; the 2px / 5px gap is drawn inside each link) and span the full bar-row height. At 375px a hit area is about 10 × 48px (72px tall rows only add the cap label above). Below `sm` a native `<details>` "Pick a day" opens a Monday-first calendar of 44 × 44px day links (same hrefs and labels; a dot marks spending) | 31 columns cannot each be 44px wide on a phone; a calendar of the same links is the comfortable path, works without JS and adds no state | planner (2026-11-18) |
| Opening a list row moves focus to the first control of its form (the Expense / Income switch's checked option; for a transfer, From). When the row holding the focus leaves the list (Delete, or a Save that moves it off the page or month) focus goes to the same row if it reappeared (moved to another day), else the next row, else the previous, else the list heading (`[data-list-heading]`, else the page's `<h1>`), with a polite announcement ("Expense deleted. Focus is on the next entry.") | The first control rather than the amount: Tab order then matches the form, and a phone does not open its keyboard on every row tap. The announcement uses a live region outside React so it survives the list unmounting when the page empties | planner (2026-11-18) |
| A capped day's label pill follows its bar: muted (`bg-border-strong`) while another day is selected; on the wallet chart coloured by direction, In `bg-income` / Out `bg-expense` with `text-surface` | One colour story per day; `text-surface` gives the right polarity in both themes (light text on the light theme's dark tokens, dark text on the dark theme's light ones) without new tokens | planner (2026-11-18) |
| `getWalletMonth` returns `projectedDays` (day N+1 to the month's end, the balance carried through the future-dated entries) next to `days`; the wallet page labels such a day "Balance after €… · projected". The charts still stop at today | The day header then always has its balance; a separate field keeps every chart, card and summary that reads `days` unchanged | planner (2026-11-18) |
| A popover opens above its anchor only when it does not fit below **and** there is more room above; the room is measured inside every clipping ancestor (the dialog body), not just the viewport; no portal still. Above, a panel higher than the room is cut to it and scrolls *(2026-12-24)* | Below stays the default so menus do not jump around; inside the Add sheet the calendar was clipped by the scrolling body, which the viewport alone does not see. A portal would have needed its own focus and outside-click handling. What sticks out at the top cannot be scrolled to: in the Transfer dialog the calendar had lost its month switch there | planner (flip), built (clipping ancestors, the cut) |
| The date picker's way back from the month view is a "‹ Back to days" button in the footer, in the date picker only (not in the shared `MonthGrid`) | The footer is where the picker's other actions are, and it comes after the grid in Tab order; the dashboard's month switcher has no day view to return to | planner (button), built (placement) |
| A negative starting balance is entered with a "±" toggle button inside the amount box, and a negative balance in the reconcile panel with the same one *(2026-12-24)*; the input keeps `inputMode="decimal"` | iOS Safari's decimal pad has no minus key and no `inputmode` value gives a numeric pad with one: `numeric` has none either, `text` brings the full keyboard for an amount that is nearly always positive, and `type="number"` rejects "1.234,56" and comma decimals and changes the value on scroll. A toggle works the same on every platform; a tap does not take focus, so the keyboard stays up | planner (toggle), built (why not an input mode) |
| The bottom sheet closes on a drag down from its handle or header (more than a third of its height, or a fast flick of at least 24px); the body is not a drag area | Dragging from the scrolling body would fight its scroll (and pull-to-refresh); handle + header is what sheet UIs use. The drag is a pointer-only shortcut, so the handle stays `aria-hidden`; ✕ and Escape remain the accessible ways to close | planner (gesture), built (thresholds) |
| Length messages say "Keep the name to N characters or fewer." (names: categories and groups 40, wallets 60; notes 500), in `normalizeName` / `normalizeNote`, the wallet form schema and the entry form schema | "under 40" read as 39 while 40 is allowed; matches the first name / surname wording | planner |
| *(2026-11-18)* Without JavaScript the /transactions Month chip's popover button is hidden like the other popover chips and a `<noscript>` link with the same label jumps to the no-JS filter form's Month select (`#no-script-month`) | The label looked like a button that did nothing; the ‹ › links keep working, and the form below is where a month is chosen without scripts. With scripts nothing changes | planner |
| **Fix (2026-11-18, found by the e2e suite): pickers focus their first item with `preventScroll`** (date picker days, month grid, the /transactions filter chips' options) | On open the focus ran before the Popover had re-placed itself above a trigger near the bottom, so the browser scrolled the page to the panel's first, below position and the panel never flipped | built |
| **Fix (2026-11-25, found by the e2e suite in Firefox and WebKit): "+ New category" focuses the new pill from an effect, not a `requestAnimationFrame`** | The state updates that remount the category picker with the new pill checked run inside the action's transition; in Firefox (3 runs in 4) and WebKit (1 in 4) the frame callback often ran before that commit, found no pill, and the pill never got focus. An effect runs after the commit. Chromium had always passed. Covered by `e2e/entries.spec.ts` ("+ New category creates the category…") in all three engines | built |
| **Fix (2026-11-25, found by `e2e/recurring.spec.ts` in WebKit): the date picker inside the Add dialog no longer closes when its month changes.** `Popover` treats focus landing on one of its own containers as staying, not leaving; the picker's month arrows take focus when clicked | WebKit does not focus a clicked button, so focus stayed on a day cell; changing month (or opening the month view) removed that cell, WebKit moved focus to the Dialog's panel, and the `focusin` outside handler closed the picker. Chromium focuses the arrow, so it never showed there; outside a dialog there is no focusable container to land on. A click outside still closes it (`pointerdown`). The Popover fix alone makes the regression test pass; the arrow focus keeps keyboard users on the arrow in Safari as in Chromium. Covered by `e2e/entries.spec.ts` ("inside the Add dialog, changing month…"), which fails in WebKit without the fix | built |
| **Fix (2026-11-18, found by the e2e suite): the charts' screen-reader day tables are hidden by an `sr-only` wrapper, not by `sr-only` on the `<table>`** | A table does not shrink to the 1px width: on the wallet page with a long wallet name the hidden table was 470px wide and the page scrolled sideways at 375px | built |

### Redesign (decided 2026-11-08; being built in the steps of SPEC "Redesign build order", step 1 done)

Chosen on the Design canvas https://claude.ai/artifact/HYiCKKzqCayiQHUjZQc3gP after three rounds of options. The
first two rows of "Interface" above (sidebar + bottom tab bar, the five-entry bar) are superseded once it is built.

| Decision | Why | Decided by |
|---|---|---|
| A real layout change, not a re-theme | The owner rejected a first pass that only re-coloured the existing layout ("just a new theme") | owner |
| The "Midnight" layout: top menu, per-day bars + running total on Overview / Transactions / wallet pages, insight cards, day-grouped lists, floating Add | Picked from fifteen directions (statement tables, three-pane workspace, calendar grid, bento tiles, wallet columns and mixes of them); the owner liked this one's dashboard, transaction list and top menu | owner |
| Light theme "Sand & Terracotta", dark theme "Graphite & Coral", switched by `prefers-color-scheme` | Picked from five palettes on the same layout | owner |
| Accent `#BC522C` and income-soft `#EDF4EE` instead of the canvas's `#C2562F` / `#E7F0E8` | The canvas values gave 4.50:1 and 4.47:1; the adjusted ones pass 4.5:1 and look the same | planner |
| Plus Jakarta Sans through `next/font/google` | The font of the chosen design; `next/font` downloads it at build time and serves it from the app, so a self-hosted instance never calls Google at runtime (the Docker build already needs network for npm) | planner |
| No sidebar and no bottom tab bar; on phones the menu is a horizontally scrolling row of pills under the top bar | Matches the chosen design; removes the 375px squeeze of the five-entry bar and gives Import & export a normal menu place | planner |
| Add entry, New wallet and Edit wallet open as dialogs via parallel + intercepting routes; their URLs still render full pages *(the two wallet forms are plain pages again since 2026-12-09, see "Audit sweep")* | Matches in-place editing; keeping the URLs keeps reloads, new tabs, `?wallet=&kind=` links and no-JS use working | planner |
| Transactions are edited in place (a row opens into a form); the edit pages stay for direct links and no-JS | The owner picked the design whose rows open in place over side panels | owner |
| /transactions shows the current month by default ("All time" in the month chip) | The day strip and day groups need a month; a long all-time list was rarely what was wanted | planner |
| Charts show one currency at a time with a currency switch; the default is the month's busiest currency | There is no conversion; mixing currencies on one axis would be meaningless | planner |
| Expense amounts in lists use the text colour, not red; a coloured dot marks the kind | A list of expenses all in red reads as alarm; income stays green | planner |
| Charts are hand-built (CSS bars + inline SVG lines), no chart library | Three small chart shapes; the project has no UI dependencies | planner |
| "No-spend days" and "pace vs last month" are new figures on Overview | Part of the chosen design; computed from existing data, no schema change | owner |
| Wallet pages show the balance after each day; the wallet list shows each wallet's month change and a balance line | Part of the chosen design; computed from existing data | owner |
| Unarchive is offered in the wallet list's Archived section | It is not destructive, so the "destructive actions one step away" rule does not apply | planner |
| The top bar is not sticky | On phones it is two rows (about 110px); pinning it would cost that much of every screen. The Add button is the one control that stays in reach | built (step 1) |
| The menu highlights the page behind a dialog, not the URL (`useSelectedLayoutSegment()` of the `children` slot) | With `/transactions/new` open over Wallets, highlighting Transactions would point at a page that is not on screen | built (step 1) |
| A page changes the Add target by rendering its own `<AddButton href>`; the shell's default hides itself through a CSS `:has()` rule, and the N shortcut follows whichever button is shown | Keeps the layout a Server Component with no per-page context or client state, works without JavaScript, and the shortcut can never disagree with the visible button | built (step 1) |
| The `@modal` slot has a null `page.tsx` at every non-dialog `(app)` route (a test enforces it), and `Dialog` also hides itself once the URL path leaves the one it opened at | A parallel slot keeps stale content on soft navigation; in `next dev` reopening the same dialog after leaving it was then ignored. The documented catch-all `@modal/[...catchAll]` makes Next 16's strict route matching reject `/login` and `/register`. The path check is a second guard that also covers a route someone forgets | built (step 1) |
| Each dialog route's body lives in one component next to its full page (`new-entry.tsx`; until 2026-12-09 also `new-wallet.tsx`, `edit-wallet.tsx`), used by the page and by its `@modal` copy | The full page and the dialog must never drift apart | built (step 1) |
| The variable Plus Jakarta Sans file (200–800 in one file) with the `latin-ext` subset | Fewer files than one per weight; `latin-ext` covers Romanian and other European diacritics in names and notes | built (step 1) |
| Account-button initials: first letters of the first and last word of the display name, or the first two letters of a one-word name; `.`, `_` and `-` split words too | Most accounts show their user ID (`alex.ungur` → "AU", `demo` → "DE") | built (step 1) |
| `Card`, `Button`, `Input`/`Select`/`DatePicker` and `PageHeader` took the new shapes in step 1 (pills, 20px cards, 44px fields, 28px titles) | Every later step builds on them; restyling them once avoids each screen doing it | built (step 1) |
| The auth pages' decorative bar row is 30 static `aria-hidden` divs in `--surface-muted`, every seventh in `--accent-soft` | An echo of the per-day charts that never competes with the form | built (step 1) |
| `pickDefaultCurrency` counts archived wallets when finding the month's busiest currency, so for a past month it can return a currency that `listUserCurrencies` (active only) leaves out; the currency switch must show the selected value even when it is not in that list | Every other per-currency figure includes archived wallets, and `?currency=` already accepts any currency the user holds a wallet in; a past month spent from a since-archived wallet should open on that spending, not on zeros | built |
| Day N is 0 for a future month: pace and no-spend days are zeros, `getWalletMonth.days` is empty | The spec defined N only for current and past months; a future month has no elapsed days | built |
| A month's income, expenses, net, top category and wallet in / out cover the whole month, including entries dated after today; only the pace, no-spend days and the per-day lists stop at day N | "This month" read literally. A future-dated entry in the current month therefore shows in the totals but not in the balance-after days, so `opening + in − out` can differ from the last day's closing balance until that date arrives | built |
| The `month` filter is ignored as soon as either `from` or `to` is given (it is still validated) | "Explicit from/to override month": mixing a month bound with one explicit bound would give a range the user never chose. Clicking a day bar sets both | built |
| The largest day is the earliest on a tie and is chosen over the whole month, not only days 1..N; its label falls back to the category, then to an empty string | Ties and future-dated entries were unspecified; the chart draws every day of the month | built |
| A currency argument must be a valid uppercase ISO code (`isValidCurrency`), else VALIDATION; a valid code the user holds no wallet in gives zeros rather than an error | The page already falls back when `?currency=` names no wallet of the user; the service only rejects what cannot be a currency | built |
| `listCategoriesWithUsage` returns a new `CategoryWithMonthUsage` type and leaves `CategoryWithUsage` as it was | Code that builds `CategoryWithUsage` values (fixtures, components) keeps compiling; existing callers get the extra fields as zeros | built |
| On the Overview chart the bars and the lines share the box but not the scale: bars are scaled so the tallest ordinary day reaches 60% of the box (a capped day reaches the top), the lines to the larger running total | Per-day amounts and running totals differ by an order of magnitude; on one scale the bars would be slivers. Keeping ordinary bars low leaves the upper part to the lines, as in the design. The legend's `title` and the chart's text alternative say so | built (step 3) |
| A day is capped only when it is more than 3× the median of the non-zero days **and** more than 1.2× the next largest day | With two equal big days (two rent payments) capping one would not make the others any more readable; the median rule alone would still cap it | built (step 3) |
| The month switcher keeps `?currency=` only when it came from the URL; a defaulted currency is picked again for each month | A currency the user chose should survive paging through months; one the page chose should follow each month's busiest currency, as on a first visit | built (step 3) |
| The previous month's running line is aligned by day number and cut to the shown month's length (31 Oct is not drawn on a November chart); lines start at 0 on the left edge | Matches the pace card ("by 8 Oct"); stretching October over November's width would compare different days. Starting at 0 shows the first day's step and draws something on the 1st | built (step 3) |
| For a past month the pace card says "over the whole month" only when day N covers the previous month; November against October says "…than by 30 Oct" | `getMonthInsights.pace` compares through min(N, previous length), so November is compared with 1–30 October, not all of it | built (step 3) |
| The Overview's wallet rows show each wallet's balance today, with the change for the shown month (also for a past month) | "Balance" means the wallet's balance everywhere else; a balance as of a past month's end was not asked for | built (step 3) |
| The currency switch is left out when the user holds one active currency and it is the one shown | A one-option switch is noise; the heading already names the currency | built (step 3) |
| `CurrencyTotals`, `CategorySpending` and `components/dashboard/spending.ts` were removed with their tests; `WalletCard` (`components/wallets/wallet-card.tsx`) is now unused and was left for step 5 | The insight cards replace the per-currency totals; Categories (step 7) builds its own split bar; the wallet list is step 5's to redesign | built (step 3) |
| The Add dialog's create actions switch on a hidden `mode=dialog` field and return `{ ok: true, message }`; the full page and the edit pages still redirect | One action per kind for both places; the no-JS full page keeps working because it never sends `mode` | built (step 6) |
| The "Added €12.40 to Food" / "Moved €20.00 from Cash to Revolut USD" line is built by the action, not the form | The server has the parsed amount, the wallet's currency and the category name; the client would have to re-parse what it typed | built (step 6) |
| Closing after a save is `router.back()` followed by `router.refresh()` on the next `popstate` | `back()` is asynchronous; refreshing straight away would refresh the dialog's URL. Seen working in the browser (the wallet list behind showed the new balance) | built (step 6) |
| The dialog's footer is outside the `<form>`, its submit attached with `form=`, pending state from `useActionState` | The form remounted after every result (the fix for React's form reset at the time); the "Keep open" checkbox and the status line had to survive that, and a live region that remounts with its text is not announced. *(Since 2026-12-24 the form cancels the reset and stays mounted; the inline editor's footer still has to be outside, it holds the Delete form.)* | built (step 6) |
| Today / Yesterday are `aria-pressed` buttons, not radios; the calendar pill reads "Other date" unless a custom date is set | They are shortcuts that set the picker's value, not a choice that posts itself (MonthGrid uses the same pattern); a third radio could not represent "some other day" | built (step 6) |
| *(superseded 2026-11-25: it is now the user's today, `todayInZone(user.timeZone)`, still passed to the form)* "Today" is the server's date, passed to the form | The form renders on the server first; a browser in another time zone would otherwise disagree with the server's default date and cause a hydration mismatch | built (step 6) |
| Sent and Received sit side by side from `sm` up and stack below it | Two 44px inputs with their currency codes do not fit side by side in a 375px sheet | built (step 6) |
| "Manage categories" is a dashed pill after the category pills, not a link in the heading row | Keeps the Tab order amount → categories → wallet that the spec asks for | built (step 6) |
| The entry form creates a category in place ("+ New category", a Server Action called from a transition, not a nested form) and "Manage categories" saves a sessionStorage draft that the next form with the same key restores once | Leaving the form to add a category lost what was typed. Forms cannot nest, so the creator's field has no `name` and posts nothing with the entry. The draft covers the remaining trip to /categories (rename, remove) | planner |
| `createCategoryFromEntryAction` lives in `transactions/actions.ts`, not `categories/actions.ts`; it revalidates the whole layout like the other category actions | It is the entry form's action (its own result shape with the new category); category names show on every page | built |
| The draft key is shared by the Add dialog and the Add page (`<user id>:new`); edit pages use `<user id>:edit-<id>`, the inline editor `<user id>:` and its id prefix, a copy (Duplicate) none; a draft older than an hour, of an entry changed since, or with a wallet or category that is gone, is dropped (whole or per field) | "The same form" for a person is "Add", wherever it opens; an edit draft must not land in another entry, nor put its older values back. sessionStorage is per tab, so another tab never picks it up, but it outlives signing out: without the user id the next person in the tab got the draft | built |
| Switching between Transfer and Expense / Income carries the typed amount and note into the new inputs; Received is not carried | The amount input is a different element per kind; the date was already state. Received has no counterpart on the other side | planner (amount), built (note) |
| The type switch uses the neutral `Segmented` look (no expense/income/transfer colours) | The shared control; the submit label and the fields already say which kind is chosen | built (step 6) |
| After a failed save, focus moves to the first invalid control | It is what has to be corrected; and the pressed button is disabled while the save runs, so focus would fall to `<body>`, outside the dialog's focus trap. Since 2026-12-24 in every form (`useFocusInvalid`): a field's error is no alert, so register, the account forms, /rates and the budgets refused without a word to a screen reader. Never out of a field somebody is typing in (another form of the page, or a page that came with the refusal): the rest of a password landed, readable, in the user ID (R3-5) | built (step 6) |
| `Popover` clears its own shift before measuring, and shifts by its position (`left` / `right`), not by a transform | Chrome on a phone goes on counting the panel where a `translateX` took it from: the page was up to 141px wider than the screen and could be dragged aside (PAGE-20). React StrictMode runs the layout effect twice in development; the second run measured the shifted panel, found a sub-pixel overflow and reset the shift to 0, so the calendar opened from the date pill stuck out of the 375px sheet | built (step 6) |
| /data's export sentences were cut to one each (the CSV one still points to the backup and to Export CSV on Transactions) and the long import text (limits, separators, Spendee pairing, "nothing is changed or deleted") moved into a closed "What can be imported" disclosure | The redesign asks for one sentence per export and a clean drop area; nothing was dropped, only folded away | built (step 8) |
| Cancel on the import preview clears the chosen files as well as the preview; "Preview import" stays as its own button | Cancel reads as "never mind"; changing the duplicates option or the files already discards a preview, so there is no need for a Cancel that keeps them. Previewing on file choice would change the two-step flow | built (step 8) |
| Files can be dropped on the drop area; a drop replaces the selection like choosing does and is not filtered by the picker's `accept` list | The panel already keeps the `File`s in state, so it was a handful of lines; the server detects formats by content anyway, so an odd file becomes a problem in the preview | built (step 8) |
| The problem card's heading is in the text colour on `--danger-soft`, with `text-danger` only for the line labels on the surface | `--danger` on `--danger-soft` measured 4.4:1 in Sand at the time; the planner then darkened the Sand `--danger` to `#A83F26` (5.0:1 on the soft tone, 6.0:1 on cards), so `FormError` and the labels now pass too | built (step 8) |
| The 44px touch targets on /data are kept at every width (download pills, Copy to clipboard, Cancel / Import, the disclosure) | One size for phones and desktop; the badges are 44px too, so the rows line up | built (step 8) |
| /transactions keeps `month` in the URL as given and treats an absent month as the current one; `?month=<current month>` is not counted as a filter, and links the page builds leave the current month out | The default view needs no parameter, so a bookmark of `/transactions` always opens on "this month"; spelling the month out must not light up "Clear" | built (step 4) |
| The CSV export route keeps "no `month` = all time"; the list's Export CSV link always writes the month it shows | A bare `/api/export/transactions` (the /data page's link) must keep exporting everything, while the list's export must match the list | built (step 4) |
| The month chip opens a dialog (a `MonthGrid` plus "‹ Oct · All time · Dec ›" links), not a listbox like the other chips | A month grid is not a list of options; the grid's own ‹ › step years, so previous / next month are links in the footer | built (step 4) |
| The in-place editor of an expense or income keeps the Expense / Income switch | It is the edit page's form; changing the kind of a mistaken entry is the same edit in both places | built (step 4) |
| Both legs of a transfer stay in the list (unless a wallet is filtered) and either leg opens the whole transfer | Each leg is a row in its wallet's history; editing one side alone would break the transfer | built (step 4) |
| The day strip shows only for a month with entries or a selected day, ignores the type and search filters and is always expenses; its tallest day is capped like on the Overview | A strip of zeros adds nothing; "expenses per day" for an income filter or a note search would be a different chart. Without the cap a rent day flattens every other bar in a 48px strip | built (step 4) |
| One card per day group; the day's net is muted, not coloured | Matches the day-grouped design; a net mixes income, expenses and transfers in several currencies, so a colour would suggest a judgement it cannot make | built (step 4) |
| The inline form's element ids carry a per-row prefix (`edit-<id>-`); the posted names are unchanged | The Add dialog (N) can open over the list while a row is open, and both forms would otherwise have `id="amount"` | built (step 4) |
| The row's `summary`, `panel` and `after` elements carry explicit keys | Without them a soft navigation between list URLs logged React's "unique key" warning for `ExpandableRow` (seen in the browser, not on a direct load); the cause was not traced further than that | built (step 4) |
| Each row has a `<noscript>` link to its edit page, besides "Open as page" inside the open row | Without JavaScript the row button does nothing, so the link inside the panel alone would never be reachable | built (step 4) |
| The floating Add button is hidden (CSS `:has([data-expandable-open], [data-add-page])`) and the N shortcut stands down while a row is open for in-place editing, and on the full Add page *(2026-12-24)* | At the bottom of the viewport the button covered the open form's Save button on phones and clipped the amount's currency label on desktop; the dialog case was already handled by the scrim. On the Add page both opened an empty form in the place of the one being filled in | planner |
| /categories reuses the Overview's currency rule (`resolveOverviewCurrency`, `?currency=` kept on month links only when it came from the URL) and clamps a future `?month=` to the current one; `overviewHref` gained a `basePath` | One rule for every month + currency page | built (step 7) |
| The split card's total is the sum of the expense categories' month amounts, not `getMonthInsights().expenseMinor` | It is the shares' denominator, so bar, legend and total agree by construction; the two figures are equal (every expense has a category, both include archived wallets) | built (step 7) |
| Legend percentages are whole numbers by largest remainder, so they add up to 100; a non-zero share under 0.5% shows "<1%" | Plain rounding gave legends of 99% or 101%; "0%" next to a category that did spend reads as a bug | built (step 7) |
| An expense category with nothing this month gets a hollow swatch and an empty share bar | It has no segment in the split bar, so there is no ramp colour to repeat; a filled neutral dot would look like another ramp shade | built (step 7) |
| Expense and Income are separate `ExpandableList`s (one open row in each) and announce in their section's visible status line, not the list's hidden one | Each section's heading and status line are where removals focus and announce, as before; the add row, outside any row, announces there too | built (step 7) |
| Income amounts in the category lists are `text-income` and unsigned; expense amounts use the text colour; a month without any is "—" | The UI direction's amount colours; the heading already says the kind, so a sign adds nothing | built (step 7) |
| The wallet chart stacks each day's money out (bottom, accent) and money in (top, income) in one bar rather than two bars side by side | Most days have only one side, so a stacked bar reads as "one bar coloured by what happened"; two bars per day would halve every bar to about 4px at 375px. `DayBars` gained an optional lower segment (`base`) instead of a second chart | built (step 5) |
| The wallet's balance line is scaled to the month's own lowest and highest balance (±15% headroom), starting on the left edge at the opening balance; the bars keep the Overview's 60% share | A balance of €7,000 that moves by €300 would be a flat line on a zero-based scale; starting at the opening shows day 1's change | built (step 5) |
| One huge day on the wallet chart is capped like on the Overview, labelled by its larger side ("In €4,200.00") | A salary or rent day otherwise flattens the rest of the month; the label keeps the amount readable | built (step 5) |
| The /wallets cards' balance line covers the month so far across the card's full width and is coloured by the month's change (muted and flat when no day moved the balance) | A line squeezed into 9/30 of a 120px box would be unreadable early in the month; the colour matches the change text under it | built (step 5) |
| "Started the month at" compares the opening with the last closing so far ("Up €2,460.85 since"; "over the month" for a past month) | The spec gave "Up/Down €… since" without a reference point; the month's last closing matches the chart and ignores future-dated entries, like the day headers | built (step 5) |
| The wallet page lists at most 200 entries of the month with no pagination, and says so with a link to Transactions when there are more | Months with more than 200 entries in one wallet are rare; Transactions already has the full, paginated list | built (step 5) |
| The new-wallet currency is posted by both the pills and the typed-code input (`name="currency"`); the last non-empty value wins (`chosenCurrency`), and with JavaScript the pills uncheck while a code is typed | One field name keeps the action and its error key unchanged; the rule makes the no-JS form behave like the scripted one | built (step 5) |
| No currency is preselected on the new-wallet form | A preselected EUR would be easy to keep by mistake, and the currency cannot be changed afterwards | built (step 5) |
| The Expense / Income / Transfer pills on the wallet page keep `returnTo=<this page>` in their link | The dialog ignores it; the full page opened without JavaScript (or in a new tab) then comes back to the wallet instead of /transactions | built (step 5) |
| The wallet page's actions moved into a "⋯" menu (`role="menu"`, arrow keys) with "Edit wallet", Archive / Unarchive and Delete; Archive / Unarchive close the menu when they succeed | The header has room for the three add pills; the rarer actions sit one step away, as the design shows | built (step 5) |
| `WalletCard` / `WalletRow` (`components/wallets/wallet-card.tsx`) were removed | Nothing used them after the Overview (step 3) and the new wallet list | built (step 5) |

### Polish pass (2026-11-26, `/impeccable polish` over the whole app on the demo data)

Checked by eye at 1440px, 1180px and 375px, light and dark, with the rows, dialogs, filters, selection mode, reconcile
and import preview open. The look is unchanged; these are the fixes.

| Decision | Why | Decided by |
|---|---|---|
| The Add dialog's footer (Keep open, Cancel, Add) is pinned to the bottom of the dialog from `sm`; on a phone it still scrolls with the form | Repeat and Tags made the form taller than a laptop screen: at 900px the Add button was below the fold. On a phone the footer is three stacked rows, too tall to pin over a sheet | built |
| /recurring has a "Transactions / Repeating entries" breadcrumb instead of a "← Transactions" link beside "New", and the header shares the list's `max-w-3xl` column | The header spanned the page while the card stopped at 768px, so "New" sat 400px from the list it adds to. The wallet page already uses a breadcrumb for a page below a menu entry | built |
| The "New group" form reads name, Colour, Add | Add sat beside the name with Colour under it, so the colour looked like a separate setting and came after the submit button in Tab order | built |
| Every export row puts its button(s) under the description | Two rows had the button beside the text (squeezing it to a 30-character column) and the third had it underneath | built |
| Drawn chevrons (`ChevronIcon`) replace the "‹" / "›" characters in the month links, the Month chip's footer, the two `<details>` markers and "Show its N entries"; a drawn slashed circle replaces "∅" for No colour. The link text and accessible name are now the label alone ("October 2026") | The month switcher and the pickers already drew their chevrons; the characters were a second, thinner style and were read out by screen readers | built |
| Text selection, the caret and native checkboxes / radios use the accent tokens | They were the browser's defaults (a blue or green highlight on the Sand palette) | built |
| A page description wraps at 75ch | On /data and /rates it ran as one 140-character line at desktop width | built |
| Fixed: the wallet pills in the entry and repeating forms read "BT Lei· Personal" | The pill is a flex box, which dropped the space before the separator; the label is now one inline span | built |
| Fixed: the /recurring list used `--border` between rows | Lists inside cards use `--surface-muted` (SPEC "Shapes and spacing") | built |
| **Not changed, for the owner to decide:** the capped day's pill on the Overview chart reads "Rent €1,199.00" when the day holds Rent (€1,150) and another expense (€49): the largest entry's name beside the whole day's total | It is the specified behaviour (`largestDay.label` + the day's amount) but reads as the price of that one entry. Options: the entry's own amount, "Rent + 1 more", or the day's total alone when there is more than one entry. It needs a service change either way | open |
| **Not changed:** a transaction row of a coloured category shows two round dots (kind, then colour), three markers in selection mode; a /categories row shows the ramp square and the colour dot | Specified on 2026-11-25 (see "Budgets and category colours" and "Filters and bulk edit"); noted because by eye the two dots read as a doubled marker when the category colour is amber or red | open |
| **Not changed:** the floating Add button covers the right-hand amounts of whatever row is behind it (from about 1300px down to `sm` the page column runs under it) | The chosen layout; `pb-32` lets the last rows scroll clear. Noted because the review screens are read at the right edge | open |

### Filters and bulk edit

Decided and built 2026-11-25 (SPEC /transactions: chip row, Selection mode; /transactions/new `?from=`).

| Decision | Why | Decided by |
|---|---|---|
| Amount range `?min=` / `?max=` in major units (decimal comma accepted), inclusive, compared with each entry in its own currency (`amount_minor` against the bound scaled by that currency's decimals); no conversion; an invalid or negative bound is an error on its field | One number works across wallets without rates; silently ignoring a typo would show a wrong list | planner |
| Several categories (`?category=1,2,3`, the old single value still works) and several tags (`?tag=1,2`): any of them matches; different filters combine with AND | The usual meaning of a multi-select filter | planner |
| The search also matches the category name and tag names (transfers still on their note) | One box finds "groceries" whether it is a category, a tag or a note | planner |
| Everything that followed the filters follows the new ones (day totals, strip, month links, Clear, CSV export and its link, the no-JS form); unknown ids match nothing and show as unknown | Same list everywhere | planner |
| The chips stay one row: Category and Tag become multi-select panels, Amount is a new chip with two inputs; category colour dots on day-list rows (carried on `TransactionView`, same query) | Usable at 375px; the colour already identifies categories elsewhere | planner |
| Bulk edit: "Select" switches to selection mode (a checkbox per row, "Select all shown", "Select all N matching" applying to the whole filtered result re-evaluated on the server); Delete, Set category (entries of its kind; the rest skipped and counted), Add / Remove tag (expenses and income; the 10-tag limit holds); a transfer leg means its transfer (Delete removes both legs, the others skip it); one DB transaction each; archived categories refused; Delete confirms with counts, says there is no undo and points to the backup; a result line afterwards and selection mode ends | After a large import many entries need the same fix | planner |
| Duplicate in an open row's footer opens Add prefilled (kind, wallet, category, amount, note, tags; transfers both sides) with today's date via `?from=<id>`; another user's / a missing id shows the empty form; archived wallet or category not preselected, and then the amount only if the wallet shown instead has its currency; the repeating rule never copied | Re-entering a similar entry is common | planner |
| An amount bound may have at most 3 decimals (the most any currency has); with more decimals than a currency has it rounds inwards for that currency (min 12.5 = ¥13 and up, max 12.5 = up to ¥12), which is exactly "≥ 12.5" / "≤ 12.5" | Integer amounts compare exactly against a decimal bound | built |
| A maximum below the minimum is an error on `max`; the list then applies the minimum only. An invalid bound is left out of the list (and of the CSV link) and named in an alert line under the chip row; the export route answers 400 for one | Showing the rest of the list is more useful than an empty page, and the alert keeps it from being silent | built |
| The per-currency scaling is a `CASE` over the ISO codes whose decimals are not 2 (from Intl, inlined) on a correlated lookup of the wallet's currency (`src/server/_filters.ts`), so it also works in queries that do not join `wallets` | No currency table in the database; the codes come from the same Intl data as `currencyDecimals` | built |
| `TransactionFilters` keeps `categoryId` / `tagId` and adds `categoryIds` / `tagIds` (merged); `ListParams.category` / `tag` became `categories` / `tags` arrays; at most 100 ids per filter | Existing callers and tests keep working; a bound on the URL and the SQL list | built |
| Multi-select chips: each option is a link that toggles its id and the panel stays open; "All …" clears and closes. The no-JS form uses native `<select multiple>` (its repeated keys are redirected to the comma form) | Keeps the URL as the state, the listbox keyboard model and the existing option selectors; a native multiple select is the accessible no-JS control | built |
| Commas in `category=` / `tag=` stay unencoded in the links the app writes | Readable URLs, as the planner's `?category=1,2,3` | built |
| Selection mode is a URL state (`?select=1`; `?select=page` ticks every shown row), kept while filtering and paging; rows become labelled checkboxes and do not open in this mode | Works without JavaScript; no nested forms (the row editors stay out of the way) | built |
| The bar is one form (`id="bulk-edit"`) and the row checkboxes join it with `form=`; with JavaScript it posts through `startTransition` so React does not reset the ticked boxes after a refused action | The form-reset gotcha in CLAUDE.md would clear the selection on a tag typo | built |
| Delete's confirmation is a server step (the action returns the counts it found; "Delete N entries" posts them back and the delete refuses if the target changed), not `confirm()` | It states the server's count for "all matching", works without JavaScript and in every engine, and cannot delete more than was confirmed | built |
| Set category, Add tag and Remove tag do not ask first; a target with nothing they apply to (no entry of the category's kind, only transfers) is an error on the field instead of a "changed 0" result | They are reversible by another bulk edit; an error keeps the selection to try another category | built |
| At most **2,000 rows** (entries and transfer legs) per call; beyond: "That is 2,345 entries; one change can touch at most 2,000. Narrow the filters (a month at a time, say) and repeat. Nothing was changed." | One transaction stays short; a month of a heavy import fits | built |
| Add tag creates the tag only when at least one entry gets it, matching an existing one ignoring case | Like the entry form and the importer: no empty tags from a no-op | built |
| The outcome travels in the redirect URL (`?done=c.4.42.0.0.3`: numbers and ids only); the page looks the names up | Shows with and without JavaScript after a redirect; a hand-made URL can only produce wrong counts, never arbitrary text. Reloading shows the line again | built |
| The month / N shortcuts are allowed while a checkbox has focus (not inside a modal) | Ticking rows puts focus on a checkbox (in Chromium), and "the shortcuts keep working in selection mode" | built |
| The "Select" / "Done selecting" button sits in the page header next to "Repeating"; the bar is sticky from `sm` only | At 375px a sticky bar would cover a third of the screen | built |
| Duplicate is a link in the footer next to "Open as page"; `duplicateInitial` lives in `transactions/form-options.ts` | The intercepted route opens it as the dialog; the full page works without JavaScript | built |

### Tags

Decided and built 2026-11-25 (SPEC "Tags"). The tables came with migration `0007`, written beforehand by the planner.

| Decision | Why | Decided by |
|---|---|---|
| Tags go on expenses and income; transfers are not tagged in this version, and repeating rules carry no tags | Keeps the first version to one kind of row; see Known gaps | planner |
| A tag name is trimmed, 1–40 characters, unique per user ignoring case, without commas; at most 10 tags per entry; a tag is created the first time it is used | Commas separate tags in the form field and the CSV cell; no separate "create tag" step to learn | planner |
| `src/server/tags.ts` lists (with use counts), renames (onto an existing name = merge, one DB transaction) and deletes (the entries stay); entry create / update replace the entry's set in the entry's DB transaction; `TransactionView.tags` is loaded without a query per row | One place for the rules; a merge is what a user renaming "Work" to "work trips" (existing) means | planner |
| The entry form's Tags field works without JavaScript (a comma-separated text input) and keeps the Add sheet one row taller | Every form in the app works without scripts; the Add sheet must stay short on phones | planner |
| Day-list rows show tags as small pills after the note, the rest as "+N" | Readable at 375px | planner |
| /transactions filters by one tag (`?tag=<id>`), as a chip and in the no-JS form; strip, totals, export and month links follow it *(superseded 2026-11-25 by "Filters and bulk edit": several tags)* | Several tags come with a later package that reworks the filters | planner |
| Tag management is a "Tags" card on /categories (count linking to the entries, rename and delete inline); no new route | Tags sit next to categories in the user's mind; the menu stays short | planner |
| **Deliberate:** Spendee labels stay appended to the note, they do not become tags | The note is part of an entry's duplicate identity: moving labels out of it would make files already imported import again | planner |
| Native CSV: an optional `tags` column; tags are not part of the duplicate identity and a skipped duplicate gains no tags | "Import adds, never changes"; old files import as before | planner |
| Backup: each entry's optional `tags` and an optional top-level list of the account's tags (unused ones survive); version stays 1; import only adds | Lossless round trip without a version bump | planner |
| The demo seeds three tags on a few entries | Shows the feature on `dev:demo` | planner |
| Merging keeps the **other** tag's spelling (renaming "work" to "OFFICE" when "Office" exists gives "Office") | The existing tag is the one the user already sees everywhere; the action says "Merged “work” into “Office”." | built |
| The suggestions in the entry form are toggle pills under the text input (the user's tags, the chosen ones first, then by use, narrowed by the name typed after the last comma, at most 8), shown once the field is focused and then left visible | No combobox to make accessible in three engines; WebKit does not focus a clicked button, so hiding on blur would swallow the click | built |
| Picking a suggestion replaces the half-typed name only when that name is part of the picked tag ("hol" → "holiday 2026"); a different new name typed before stays | Otherwise a deliberately new tag would be lost by clicking a suggestion | built |
| "Keep open for another" keeps the tags for the next entry (amount and note are cleared, Repeat goes back to Never) | Tags are usually shared by a run of entries (a holiday's expenses) | built |
| The first entry of an "Add with Repeat" gets the tags; the rule's later entries do not | The rule carries no tags (planner); the entry typed is still an ordinary entry | built |
| A `tags` cell on a CSV transfer row is a problem, not ignored; also on wallet and category rows | Same as a category on a transfer row; silently dropping data is worse than asking | built |
| The CSV `tags` column is the last one; the export writes the names sorted, joined by ", "; the formula guard covers the whole cell | Keeps the header order the Statement Importer's writer follows (a prefix); one cell is one spreadsheet value | built |
| A tag only skipped (duplicate) rows name is not created by an import; a backup's top-level list is created even when unused | "Import adds, never changes": a re-import adds nothing, not even a tag; the list exists so unused tags survive | built |
| The backup's top-level list is `tags: [{ name }]` (objects, not strings) | Room for a later field (a colour) without another shape | built |
| The Tags card counts all time and every wallet group; "Show its N entries" opens `/transactions?month=all&tag=<id>` ("Show its entries", without the number, with a group selected: that list is narrowed to it) | The count is about the tag, not the month on /categories | built |
| The open tag row puts the name first and the entries link next to Delete | Opening a row focuses its first control, which must be the name (as the category rows) | built |
| An unknown `?tag=` (deleted, or another user's) reads "Unknown tag" in the chip and matches nothing | The URL stays honest about what is filtered; Clear removes it | built |

### Recurring entries

Decided and built 2026-11-25 (SPEC "Recurring entries"). The table and `transactions.recurring_id` came with migration
`0007`, written beforehand by the planner.

| Decision | Why | Decided by |
|---|---|---|
| No scheduler: due occurrences become entries lazily, when the user next uses the app (every page, export download and Server Action sees the entries up to the user's today) | A self-hosted single container has no reliable background job, and nobody looks at the data while not using the app | planner |
| Occurrences are counted from `startDate`: a rule from the 31st lands on shorter months' last day and returns to the 31st; 29 Feb yearly lands on 28 Feb in other years; the date maths is a pure module (`src/lib/recurrence.ts`) | Counting from the previous occurrence would drift to the 28th for good after February | planner |
| Catching up after an absence creates every missed occurrence on its own day, at most 300 per rule per run (`MAX_OCCURRENCES_PER_RUN`); the rest follow on the next request | The history should be what it would have been; the bound keeps one request short after years away | planner |
| Created entries are ordinary entries carrying `recurringId`; editing or deleting one does not touch the rule; deleting the rule keeps its entries (`set null`) | A rule is a convenience for typing, not a second source of truth | planner |
| Editing a rule changes future entries only | Past entries are history the user may already have corrected by hand | planner |
| Paused rules create nothing and do not backfill; resuming continues from the first occurrence on or after the day of resuming. A rule whose wallet, wallet group or category is archived when an occurrence falls due is paused then (and shown with the reason); the user resumes it by hand | A pause means "not while I'm away"; silently filling an archived wallet would break the archive rule | planner |
| Expenses and income only; recurring transfers are a known gap | Keeps the first version to one kind of row per occurrence | planner |
| Removing a category "moving its entries" moves its rules too, in the same DB transaction; a rule counts as use for the kind change; deleting a wallet without entries deletes its rules (FK cascade) and its confirmation says so | A rule must never point at a category of the other kind or at nothing | planner |
| Creation lives in the Add form (expense / income being created): a "Repeat" select (Never … Yearly), "every N" and an optional end date; the entry is the rule's first occurrence; a past start says before saving how many more entries saving adds | One place to add things; the rule starts from a real entry | planner |
| `/recurring` lists the rules with pause / resume, edit and delete; not in the top menu (linked from the /transactions header and from the marker on rule-made entries); "New" opens the Add form with Repeat preselected | Rules are set up rarely; the menu stays short | planner |
| The backup carries an optional `recurring` list (wallet by the file's id, category by kind + name) and each entry's optional `recurringId`; version stays 1; import adds a rule the account lacks and skips an identical one; not in the CSV | Lossless round trip without a version bump; a CSV moves entries, not rules | planner |
| The demo seeds two rules (monthly salary and rent on the 1st, from last month) with their entries linked | Shows the feature on `dev:demo`; the 1st keeps the seed's counts the same on every day of the month | planner / built |
| The hook is `getCurrentUser` (`src/lib/auth.ts`), right after the session is resolved: it is React-`cache`d per request, already knows the time zone, and every page (via `requireUser`), every Server Action and the export route handlers go through it before reading anything; the layout and the page of one render await the same promise, so neither can read before the entries exist | A layout-only hook would race the page (they render concurrently); a page-by-page call would be forgotten somewhere | built |
| The hook's cost when nothing is due is one indexed query (`user_id = ? and paused_at is null and next_date <= today`); each due rule is caught up in its own DB transaction: `SELECT … FOR UPDATE` on the rule row, re-check paused / `next_date` under the lock, insert its entries, move `next_date`, commit | Two requests at once: the second waits on the lock, then sees the new `next_date` and does nothing (checked with 8 concurrent runs on a real Postgres: 401 entries, none twice) | built |
| A failure inside the hook is logged (`console.error`) and does not fail the request | A broken rule must not lock the user out of every page; the next request retries | built |
| The mutations that change when a rule runs (create, edit, resume) catch the rule up inside their own DB transaction, with the caller's today | A Server Action's redirect renders in the same request, after `getCurrentUser` already ran: without this, today's entry would only appear on the next page load | built |
| The pause reason is not stored: `RecurringView.blockedBy` is worked out from the wallet / group / category at read time ("The wallet “Cash” is archived.") | No schema change; the reason shown is the one that blocks resuming now (after unarchiving, the rule shows plain "Paused" and Resume) | built |
| Resume uses the later of today and the stored next date, so pausing and resuming on the same day never makes a second entry for today | `firstOccurrenceOnOrAfter(today)` alone would repeat today's occurrence when it was already made | built |
| The rule's kind cannot be changed by editing; the category picker offers the kind's categories (plus its own archived one) | Same as editing an entry's category; switching expense ↔ income is a new rule | built |
| Editing keeps the schedule's anchor (`startDate`) when the frequency, interval and next date are unchanged; changing any of them restarts the schedule at the new next date, which must then be today or later. An end date before the next date ends the rule; one before the anchor is refused. An ended rule continues when given a next date | "Future entries only", with a predictable way to move the day of month; the 31st survives an amount-only edit | built |
| "Every N" is 1–99 | Enough for any real schedule; keeps the input two characters wide | built |
| The Repeat state (frequency, every, until) is React state in `EntryForm`, reset to Never after a "Keep open for another" save | It survives a refused save like the kind does; resetting it stops a second save from creating a second rule by accident | built |
| The marker is a small loop icon after the category with "(repeats)" for screen readers; the link to /recurring is in the open row's footer ("Repeating entry"), not on the marker | The marker sits inside the row's button, where a link cannot go | built |
| An imported rule keeps the file's next date and paused state (paused as of the import); its due entries are made by the next request like any rule's. A rule matches an existing one on wallet, category, kind, amount, note, frequency, interval, start and end date; next date and paused are not compared | Re-importing one's own backup must add nothing, even after the rule moved on | built |
| A category named only by a backup rule (not in the file's `categories`) is created like any other category the import needs | The rule names its category by kind + name, so the file may not list it | built |
| *(merge with budgets)* Removing a category moves its rules to the replacement but not its budget (the budget goes with the category, as the budgets work decided); a rule blocks the kind change before the budget removal that an allowed change makes. An import writes categories, then budgets, then rules, then entries | Each feature keeps its own rule; the order lets budgets and rules point at created categories and entries at created rules | built |

### Wallet groups

Decided 2026-11-09 with the owner (the design is SPEC "Wallet groups"; steps 1, data model and services, and 2, the interface, are built).

| Decision | Why | Decided by |
|---|---|---|
| Wallet groups inside one account, not separate books or users; groups are user-defined; categories stay shared | Personal and business money should be looked at apart without a second login or duplicated categories; transfers between the two stay ordinary transfers | owner |
| `wallets.group_id` is NOT NULL with ON DELETE RESTRICT; a group is deleted only when empty and not the user's last | A wallet can never be left without a group, and deleting a group never moves or removes money | planner |
| *(superseded 2026-11-09 by Postgres)* Migration `0002` rebuilds `wallets` by hand and gives each user a `Personal` group; a wallet with a missing owner makes it fail and roll back instead of being dropped | `ALTER ... ADD NOT NULL` cannot work on a populated table; losing a row silently is worse than refusing to start (the pre-migration copy exists) | built (step 1) |
| Group names are unique per user ignoring case, compared case-folded in the service; there is no DB unique index | Same as categories; keeps the migration to the rebuild of one table | built (step 1) |
| A group of another user in a `groupId` option behaves like an empty group; in a mutation it is NOT_FOUND on `groupId` | The rule for every other foreign row | built (step 1) |
| The backup stays `version: 1` with an optional `group` per wallet | Old files still import (into the target group) and new files lose nothing; a version bump would reject them for no gain | built (step 1) |
| An import never moves an existing wallet between groups; only created wallets get the backup's group or the target group | "Import adds, never changes" | built (step 1) |
| The selected group is a cookie (`et_wallet_group`, one year; *until 2026-12-24* `et_group`, `httpOnly`), set by a Server Action from a plain form; the switcher is hidden below two groups | No URL parameter to carry through every link and `returnTo`; works without JavaScript; one group changes nothing in the interface | built (step 2) |
| `selectGroupAction` falls back to `/` (not `/transactions`) when `returnTo` is missing or unsafe | The switcher lives on every page, so the safe place to land is the Overview | built (step 2) |
| The expense / income wallet picker (pills) shows the group as a muted suffix instead of grouping | Pills cannot be grouped like `<optgroup>`; the transfer selects do group | built (step 2) |
| Entry forms and the inline row editor offer every wallet, not just the selected group's | A transfer can cross groups; the selected group only decides the default wallet | built (step 2) |
| The Groups card is on the Wallets page, rows open in place like Categories, and deleting is only offered when it can succeed (the panel says why not otherwise) | No new route or dialog; same interaction as categories | built (step 2) |
| The demo data has Personal and Business, a business wallet with entries and one transfer between the groups | Lets the scope be seen working on `npm run dev:demo` | built (step 1) |
| *(2026-11-18)* Groups are ordered by a `position` column; new groups go last; Move up / Move down buttons swap with the neighbour of the same archived state; migration `0001` back-fills 1..n by name ignoring case | Keeps today's order on upgrade; buttons (not drag and drop) work without JavaScript and by keyboard; active and archived groups are shown apart, so each list is ordered on its own | built |
| *(2026-11-18)* Group colour: optional, one of six palette tokens (`--group-red` … `--group-violet`, light and dark in `globals.css`), checked in the service, not in the database; shown as a decorative dot next to the name | Same theme-token rule as every other colour; a fixed palette keeps the dots legible in both themes; without a DB check a palette change needs no migration (unknown values read as none) | built |
| *(2026-11-18)* No colour dot inside the wallet pickers or the switcher's options | Native `<option>` / `<optgroup>` cannot hold one, and the expense / income pills already carry the group as text; the switcher shows the selected group's dot in front of the select | built |
| *(2026-11-18)* An archived group's wallets count as archived where archived wallets are hidden (active lists, Overview balance and month totals, entry pickers, wallet page add buttons) but their history keeps counting where an archived wallet's does (Transactions, insights, category usage, exports) | The planner proposed leaving them out of every "All groups" total and list; that would make archiving a group change past totals, which contradicts "groups do not change any balance or total rule" and the archived-wallet rule (history stays). Treating them like archived wallets is the least surprising reading and needs no change to the transaction, insight or category services | built |
| *(2026-11-18)* An archived group leaves the switcher and the group pickers; a selected scope or `selectGroupAction` naming one means All; a wallet cannot be created in or moved into one (the edit form still offers the wallet's own archived group); an import cannot target one | The planner's proposal; mirrors "archived wallets are hidden from pickers" and keeps a stale cookie harmless | built |
| *(2026-11-18)* The last unarchived group can be neither archived nor deleted; an empty archived group can always be deleted; the default group is the oldest unarchived one | There is always somewhere for a new wallet to go and something for the switcher-less interface to show | built |
| *(2026-11-18)* The services do not refuse new entries on a wallet whose group is archived (only the pickers stop offering it) | SPEC: "nothing else about a transaction depends on the group"; changing the transaction / transfer rules is outside the groups area and the UI already prevents it | built |
| *(2026-11-18)* Archived groups are shown (with All) in a closed "Archived groups" `<details>` on the Wallets page with their wallets, Unarchive and Delete when empty; the Groups card lists only unarchived groups | Same pattern as the "Archived" wallets list (renaming one in place was added later the same day, see below) | built |
| *(2026-11-18)* The backup gains an optional top-level `groups: [{ name, color, archived }]` in display order; an import creates every listed group the account lacks (empty ones too), after the account's own groups, and never changes an existing group | Round-trips order, colour and archived state without a version bump; old files still import; "import adds, never changes" | built |
| *(2026-11-18)* An archived group can be renamed and recoloured without unarchiving it: an Edit toggle in its row of the "Archived groups" section opens the Groups card's form (the service always allowed it) | Unarchiving just to rename showed it in the switcher meanwhile; one form for both lists | planner |
| *(2026-11-18)* The entry services refuse new entries (and moving an entry) onto a wallet whose group is archived, exactly as onto an archived wallet; an entry already on it keeps it when edited | Before, only the pickers hid such wallets; the rule now holds for every caller | planner |
| *(2026-12-01)* Several wallets are moved into a group from the Groups card of the Wallets page: "Move wallets here" in an opened group's row, and "Move wallets into it" in the "New group" form, rather than by exporting and re-importing groups in more formats | After an import every new wallet lands in one group, and moving them one Edit dialog at a time was slow; the app's CSV and backup already carry the group, so the gap was in the interface | owner (ask), planner |
| *(2026-12-01)* Moving several wallets is all or nothing: one id that is not the user's wallet moves none; wallets already in the group are left alone and not counted in the message ("Those wallets are already in X." when none changed) | The message then says what actually changed; a stale page with a deleted wallet should not half-apply | owner (ask), planner |
| *(2026-12-01)* Archived wallets can be moved, and so can wallets of an archived group; nothing goes into an archived group | The same as moving one wallet through the edit form; tidying old wallets into a group is a reason to move them | owner (ask), planner |
| *(2026-12-01)* At most 200 wallets per move (after removing duplicates) | Far above any real account, and it keeps one request bounded | owner (ask), planner |

### Reports

Built 2026-11-25 (SPEC "Reports").

| Decision | Why | Decided by |
|---|---|---|
| *(2026-11-25)* A yearly view at `/reports`, a new top-menu entry "Reports" between Categories and Import & export, with its null page under `@modal/` | Every other view is one month | planner |
| *(2026-11-25)* `?year=YYYY`, default the current year in the account's time zone, a year stepper like the month switcher, no stepping into the future | The same URL-state pattern as `?month=` | planner |
| *(2026-11-25)* The Overview's currency switch, "All in <currency> / <currency> only" switch, conversion (each day at that day's rate, a currency without a rate left out and named, the same notes and Rates link) and wallet-group scope, reusing its pieces | One rule for every converted view | planner |
| *(2026-11-25)* Transfers never count; archived wallets and categories do | It is history | planner |
| *(2026-11-25)* Contents: the year's income / expenses / net against the previous year (the current year against the same period of the previous one), a month-by-month chart linking each month to the Overview, category-by-month tables for expenses and income linking each cell to the filtered /transactions; an empty state for a year with no entries | The planner's brief | planner |
| *(2026-11-25)* A year is one `getConversion` over the previous and the shown year (one provider range request at most, none once stored) and one SQL query grouped by date, kind, currency and category; nothing per month | Up to 731 days of rates and a year of entries must not mean 12 round trips | planner |
| *(2026-11-25)* "Same period" for the current year is 1 Jan – today against 1 Jan – the same date a year earlier (`addMonths(today, -12)`: 29 Feb → 28 Feb) | The day-precise version of the Overview's "through day N" pace | built |
| *(2026-11-25)* The year's totals, chart and tables include entries dated after today (like the Overview's month figures); only the compared figure stops at today, and the card says "€X by 25 Nov vs …" when the two differ | The totals then match the chart and the tables, and the comparison stays like-for-like | built |
| *(2026-11-25)* Income and expenses are two bars per month on one scale; net is a separate small row of up / down bars on its own scale (labelled "Net (own scale)"), with the compact net written under each month from `sm` up; no cap rule | Net can be negative and is much smaller than either flow, so drawing it on the bars' scale (or as a second axis) would make it unreadable; months rarely have one outlier the way days do | built |
| *(2026-11-25)* The net row has no figures below `sm` (twelve 28px columns cannot hold "+€1.2K"); the figures are in each month's link name, its `title`, the hidden table and the Net card | Text that would truncate or overlap reads worse than none | built |
| *(2026-11-25)* Future months are not links (the Overview would clamp them to the current month) and are drawn as `--chart-future` stubs | A link that lands somewhere else is a trap | built |
| *(2026-11-25)* The category tables use whole units without a symbol ("1,235"), the currency named once above the table, the exact amount in each link's accessible name and `title` | Thirteen money columns with cents and symbols do not fit even at 1280px | built |
| *(2026-11-25)* On phones the tables scroll sideways inside their card with a sticky category column; the scroller is `relative` | The page must not scroll sideways; the `sr-only` caption (absolutely positioned) otherwise escaped the scroller and widened the page by the table's width — the e2e layout check caught it | built |
| *(2026-11-25)* Only non-zero cells are links; zero cells are a muted dash. A row total links to the category over the year (`from` / `to`), a month total to that month and kind. Links carry `currency` (and `view=only`) so the day strip shows the same currency | A link to an empty list is noise; the totals deserve the same drill-down as the cells | built |
| *(2026-11-25)* The default currency for a year is the one with the most entries in that year (`pickDefaultCurrencyBetween`, `pickDefaultCurrency`'s rule over a date range; `pickDefaultCurrency` now calls it) | The month rule applied to the year; a one-line refactor instead of a second copy | built |
| *(2026-11-25)* `currencyConditions` and `converter` in `insights.ts` are exported (unchanged) for `reports.ts` | Reuse the month services' scoping and conversion instead of copying them | built |
| *(2026-11-25)* Net's comparison has no percentage ("vs +€900.00 in 2025"); income and expenses show whole-percent change, "nothing in 2025" when the previous figure is 0 | A percentage of a net amount that can change sign reads badly | built |
| *(2026-11-25)* The year stepper has no picker (the month switcher has one); years start at 1900 | Years are few and one step apart; plain links work without JavaScript | built |
| *(2026-12-02)* The at-a-glance spending breakdown ("Where it went": the month's expenses by category) lives in Reports as a **month view** behind a period dropdown, not on the Overview | First planned as an Overview section; the owner moved it so the Overview stays as it is | owner |
| *(2026-12-02)* Under "All groups", the month view shows a line of each wallet group's spending, each group a button that narrows the page to it (`selectGroupAction`); archived groups with spending are plain text so the line adds up | The owner wants to see which group the money went from without switching first | owner |
| *(2026-12-02)* The Overview's "Top category" card stays | The month view does not replace it | owner |
| *(2026-12-02)* `/reports` with no parameters still opens on the current year; `?month=` opens the month view (clamped to the current month, wins over `?year=`). The year stepper is replaced by a period dropdown (‹ label ›, a month grid with "Whole year", quick links "This month" / "This year" / "All of 2026") | Existing links and habits keep working; one control reaches both views, and the quick links are the no-JavaScript path | planner |
| *(2026-12-02)* The year chart's month columns open that month's report (in the shown currency) instead of the Overview; the month view links to the Overview with "Day by day on the Overview" | A report leads to a report; the Overview is one click further for the daily detail | planner |
| *(2026-12-02)* The month view lists the first 8 expense categories and folds the rest into one `<details>` row ("6 more categories", their combined percent and amount); nine or fewer are all shown | A long tail of small categories buries the large ones; folding a single row away saves nothing | planner |
| *(2026-12-02)* No month-over-month figures per category in the month view; only the totals compare with the previous month | Keeps the breakdown digestible; the year view's tables already show a category across months | planner |
| *(2026-12-02)* The month's comparison: a past month against the whole previous month; the current month against the same days of the previous month (`addMonths(today, -1)`, clamped at the previous month's end); a previous month in another year is named with its year ("December 2025") | The year view's rule applied to a month; "against December" alone would be ambiguous in January | built |
| *(2026-12-02)* `getMonthReport` is one SQL query over the previous and the shown month, grouped by date, kind, currency, category and wallet group; the per-group sums come from the same rows | The year report's pattern; the group line costs no extra query | built |
| *(2026-12-02)* The segmented bar of /categories' "Spending split" is a shared `SplitBar` component used by both pages, rendering the same markup as before | One bar, not a copy | built |

### Audit sweep (2026-12-09)

The report is `docs/audits/2026-12-09-project-sweep.md`; the proof of each finding is a test in `tests/audit/`, named by
the finding's ID. The rows below are the decisions the fixes needed.

| Decision | Why | Decided by |
|---|---|---|
| **Amounts are capped at `MAX_AMOUNT_MINOR` = 10^13 minor units** (an entry, a received amount, a budget, the absolute value of an initial or reconciled balance), in `parseAmount`, the services and every import format | Up to `Number.MAX_SAFE_INTEGER` was accepted, where formatting lost the last digit and a balance could be rounded silently (CORE-4). 10^13 is €100 billion, or about 6 million US dollars in a two-decimal currency worth 1/16,000 of a dollar, and leaves three orders of magnitude before sums stop being exact | planner |
| **`transactionCount` of `listCategoriesWithUsage` is always account-wide**; the figure for the selected wallet group is the separate `scopeCount` | The row decides what to offer (plain Remove, move-and-remove, the kind switch) from the same use the services check, which is account-wide; scoped, it offered actions that were then refused (CORE-1) | planner |
| **Period views start at January 1901** (`FIRST_PERIOD_MONTH`, `FIRST_PERIOD_YEAR`): the Overview, /transactions, /categories, wallet pages and /reports treat an earlier month or year in the URL like an invalid one. Entry dates stay valid from 1900-01-01 and such entries are listed under "All time" | Every month view reads the month before it, the year view the year before, and conversion a week of rates before the range; in January 1900 all three were invalid dates and the page answered 500 (TIME-3). Guarding each computation was the alternative; one bound is less code to get wrong | planner |
| **During a rates outage a date before every stored day has no rate**: its currency is left out and named. With complete rates the first stored day still stands in for earlier dates (dates before the provider's data begins) | SPEC's outage rule is "the most recent stored day on or before each date"; a later day's rate was being used without a note (TIME-4) | planner |
| **Budgets get a conversion when the held currencies and the budgets' own currencies are more than one in all** (`budgetsNeedConversion`) | A budget may be in a currency no wallet holds; counting only held currencies left such a budget with nothing spent (TIME-5) | planner |
| **/reports totals round a converted sum once per date, kind and currency, as the Overview does**; category and group rows round their own sums, so converted they can differ from the total by a minor unit | The two pages showed different totals for one converted month (TIME-6). A difference inside one page, between a total and its rows, is the smaller surprise | planner |
| **A selection that is one JSON backup may be up to 64 MB** (`IMPORT_MAX_BACKUP_BYTES`, on the unpacked size); every other selection keeps 5 MB, checked before parsing. A file counts as a backup when it starts the way the app writes one (`{` then `"app": "expenses-tracker"`). The request limit (`IMPORT_MAX_REQUEST_BYTES` = `serverActions.bodySizeLimit` = `proxyClientMaxBodySize`) is 65 MiB, for every Server Action | The app could not read back its own backup past about 25,000 entries, and a backup cannot be split (IMPEXP-4). The format stays indented JSON. Trade-offs: a hand-made backup whose `app` key is not first is accepted only up to 5 MB; a zip over 64 MB gets the general 5 MB message; a reverse proxy in front must allow 65 MB bodies | planner |
| **The sign-in and /account limiters count an attempt before the password check** and take it back when the check did not fail (`RateLimiter.undoFailure`); a profile save goes through the limiter only when it will really check the password (`profileChangeChecksPassword`) | Parallel attempts all passed the limit while their checks ran (AUTH-2); a names-only save cleared the counter, and was refused while locked (AUTH-1) | planner |
| **The development-database guard resolves a URL the way `pg` does and does not look at the host** (`mayBeDefaultDevDatabase` in `scripts/reset-password.mjs`, used by `db:reset` too): port 5433 with database `expenses`, whatever the host, scheme, credentials or query; a URL it cannot read counts as that database | It compared strings, so `postgresql://…` or `127.0.0.1` let `db:reset --yes` wipe the real data without asking (OPS-1). The first fix listed loopback names, and `127.1`, `localhost.`, `2130706433` or a name in `/etc/hosts` still got through (REVIEW-4 / SWEEP2-3): no list of spellings is complete. The cost: a remote database of that name on that port also has to be confirmed by typing "reset" | planner |
| **`pg-major-upgrade.sh` writes, checks and reads its dump through a container of the `backup` service**, into `BACKUP_DIR`; it refuses a Compose file without that service before stopping anything | On Linux the backup folder is created by Docker and owned by root, so an operator in the `docker` group could not write the dump from the host shell (OPS-2) | planner |
| **The pool gives up connecting after 10 s** (`connectionTimeoutMillis`); the same limit applies to a request waiting for a free client | A database host that drops packets made the first request hang for the system's TCP timeout | planner |
| **Statement Importer: a remembered wallet is used only while it is in the current wallet list**, like a remembered category; the page never adds a wallet back by itself | A rule or remembered account brought back a wallet the tracker's context file had left out as archived, and the app then refused the whole CSV (IMPORTER-2) | planner |
| **The Add dialog's form prefixes its element ids with `add-`** (the default of `EntryForm` for `variant="dialog"`) | The dialog opens over any page, the full edit pages included, whose forms use the plain ids; labels in the dialog then focused the page behind it (UICODE-5) | planner |
| **The Wallet chip offers the selected group's wallets plus the filtered wallet when that one is in another group**; an id that is no wallet of the user reads "Unknown wallet", as the Category and Tag chips do | SPEC lets an explicit `?wallet=` win over the group, but the page looked the wallet up inside the group only (UICODE-3) | planner |
| **Long unbroken names wrap** in a pill picker and in a page header (`wrap-anywhere`) instead of being cut with an ellipsis; **headline figures** (the Overview's month total, a wallet's balance) drop to 26px below `sm` when longer than 16 characters and may wrap, never truncate | A picker choice or a balance must not be hidden; at 375px a 60-character name or an amount in the billions widened the page (UILIVE-2, UILIVE-5) | planner |
| **Outside `/data`, the proxy refuses a Server Action or form post above 1 MiB** (`ACTION_MAX_REQUEST_BYTES`, by `Content-Length`, 413 "The request is too large.") | The body limits raised for the backup upload are global in Next.js (there is no limit per action), so the sign-in form accepted 65 MB (REVIEW-2). A post without a `Content-Length` is left to Next's own limit, because a reverse proxy may re-chunk a body | planner |
| **Passwords have at most 1024 characters, email addresses at most 320**; an over-long sign-in field gets the ordinary "Invalid user ID, email or password" before the limiter or the hash sees it | A bound on what an unauthenticated form can make the server hash or keep as a limiter key (REVIEW-2). A password longer than 1024 set before this cannot sign in any more and needs `reset-password.mjs`; none is expected | planner |
| **Days before 1999-01-04 are never asked of the rates provider** (`PROVIDER_FIRST_DATE`) and simply have no provider rate | The ECB series starts there and Frankfurter answers an earlier range with 404, which counted as an outage and paused every fetch for ten minutes (REVIEW-3) | planner |
| **A zip with one `.json` file gets the backup limit only when that file starts like a backup**; its first 256 bytes are inflated on their own to tell (`zipEntryHead`) | The name alone decided, so 64 MB of anything was inflated and decoded before the content was looked at (REVIEW-6) | planner |
| **A lookup keyed by text from a file, a form or a URL uses a `Map`, a `Set` / `includes`, or `Object.hasOwn`**, never `key in obj` or a bare `obj[key]` on a plain object | A Spendee Type cell of `constructor` found `Object` and crashed the preview (SWEEP2-1) | planner |
| **A backup's `archivedAt` must fall on a supported date in UTC** (`FIRST_DATE` to the new `LAST_DATE`, 2999-12-31, both in `src/lib/dates.ts`) | Anything `Date.parse` reads passed the preview, and Postgres then refused year 0 in the write (SWEEP2-2) | planner |
| **A repeating entry whose amount is above `MAX_AMOUNT_MINOR` is blocked like one with an archived wallet or category**: paused when due, creating nothing, with the reason on /recurring; editing the amount lifts it (`RecurringView.blockedFix` tells the page which remedy to name). The amount is not clamped | Only a rule saved before the cap can be in that state, and it kept writing entries no other path accepts (SWEEP2-4) | planner |
| **A control that needs scripts keeps its native fallback in the server markup, hidden while scripts run** (Tailwind's `noscript:`, the CSS `scripting: none` media feature), and swaps it out at hydration: the date picker is an `<input type="date">` until then | A `<noscript>` input cannot give exactly one posted `date` field before and after hydration (LIVE2-3). A browser without the media feature keeps the old behaviour | planner |
| **Without scripts the entry form's Expense / Income / Transfer switch is links to `?kind=`**, on the Add page and on an entry's edit page (which then drops the stored category) | Categories belong to a kind, so the switch has to re-render the form; a second form would duplicate it (LIVE2-4) | planner |
| **A money figure in a card is never cut**: `InsightCard` and the wallet cards size the figure to the card (`cqi`) from its width estimated per character (`figureEms` in `src/components/ui/fit-figure.ts`, measured against Plus Jakarta Sans 800), down to a floor, then wrap. A text value (a category name) may end in an ellipsis with a `title` | "€5,724.…" on a 320px phone hid the cents and nothing showed the full value (LIVE2-8). The estimate is tuned to this font: a font change needs it measured again | planner |
| **Link text is `--accent-hover` (the `--link` token) on every background**; `--accent` as text only inside popovers on `--surface` (4.68:1). The accent badge's text is `--accent-soft-foreground` | `--accent` on the Sand background is 4.19:1 at 12 to 13px (LIVE2-9); the token values did not change | planner |
| **`Label`, `CardHeader` and `EmptyState` text wraps anywhere; a button label or a pill that holds a name cuts the name, never an amount**; a pill's radius is half its one-line height, so a wrapped pill is a rounded box | Maximum-length names without spaces widened seven pages on a phone (LIVE2-6, LIVE2-7 and the hunt that followed); wrapped text ran into a full pill's corners (LIVE2-11) | planner |
| **`EmptyState` renders an `h2`** (`headingLevel={3}` inside the Add dialog, under its `h2` title) | It was an `h3` straight under the page's `h1` (LIVE2-10) | planner |
| **New wallet and Edit wallet are plain pages, not dialogs; only `/transactions/new` is intercepted**, and no route the Add dialog (N) can open over may be. A save redirects to the wallet's page; the forms' dialog variant and the actions' `mode=dialog` branch are gone | With the Add dialog opened over a directly loaded `/wallets/new` or `/wallets/<id>/edit`, the refresh behind it ("+ New category", a save) brought the wallet page back as its own dialog (Next.js intercepts for any request carrying `Next-URL`), the Add dialog became the full `/transactions/new` and both forms lost what was typed (LIVE2-1). Two rules in `src/proxy.ts` that dropped `Next-URL` made pages request themselves without end and were taken out. Of the two ways left, this one and making N a full navigation on those pages, the owner chose this one. What it costs: creating or editing a wallet leaves the page it was started from, and a save lands on the wallet instead of back on that page | owner |
| **Left as they are, and recorded under Known gaps:** a lone comma in a three-decimal currency (CORE-5) and a CSV transfer between two wallets with one name (IMPEXP-2) | Both follow a rule SPEC states; changing either would refuse input that is correct today | planner |

### Bug sweep (2026-12-24)

The report is `docs/audits/2026-12-24-bug-sweep.md`; its proofs are the `S24-*` tests in `tests/audit/` and, for what needs
a real Postgres or a browser, tests in `e2e/`. The rows below are the decisions the fixes needed.

| Decision | Why | Decided by |
|---|---|---|
| **One import at a time per account**: `runImport` locks the account's `users` row before it plans | Two overlapping runs of one file (a second tab, or "try again" after a proxy gave up on an upload the server was still writing) each found none of the other's entries and doubled every row (RACE-1). `FOR NO KEY UPDATE` lets ordinary entries be saved meanwhile. Wallet groups take the same lock (`lockAccount`, `src/server/_lock.ts`) before they check that a name is free: locking the existing group rows missed one that another request had just added (RACE-5). So does every change of a category, and a reconciliation, which may add "Balance adjustment" (R3-4): one name in two spellings could be added twice at once (RACE-7), and an import failed on a category it was about to create when another tab had just added it (RACE-8). The price: such a change waits while an import of the same account is being written (about five seconds for 50,000 rows) | planner |
| **`db.transaction` retries a deadlock (40P01) and a foreign-key failure (23503, or 23001 from PostgreSQL 18 on), five attempts in all**, in one place (`retryOverlaps` in `src/db/index.ts`), instead of one lock order across the services | A due repeating entry and the removal of its category, two tag merges, or a save and a delete of the same row ended in a server error for one of the two (RACE-2, RACE-3). A common lock order would have to hold for every pair of services, cascades included; the retry covers new ones too. Nothing was written by the attempt that lost, and the callbacks only touch the database | planner |
| **Next.js's agent upgrade reminders are off** (`experimental.agentUpgrade: false`) | Since 16.5 `next dev` adds a block to the tracked `AGENTS.md` (a dirty tree, which `make release` refuses) that tells coding agents to follow the upgrade steps the CLI prints, and an agent's `next dev` / `next build` asks npm for advisories and can stop with them (HOST-7). Upgrades here come from Dependabot, a week after a release at the earliest; committing the block instead would have let an agent step around that | planner |
| **`pg-major-upgrade.sh` keeps the override file it replaces**, and its "Back to …" line puts that file back | After a second upgrade the line deleted the only override, so PostgreSQL 17 started on the volume of before the first upgrade: old data, or none (HOST-1). One small file per upgrade stays next to the Compose file | planner |
| **An import preview that answers after the selection or an option changed is dropped**; the inputs stay usable while a preview is prepared and are disabled while an import is written | The late preview was shown for the new files, so "Import" wrote files nobody had previewed (RACE-4). Another file can be chosen at once; its preview still waits for the old answer, since a page's actions run one after the other | planner |
| **How many decimals a currency has is a fixed table in the app** (`OTHER_DECIMALS`, `src/lib/money.ts`), not what `Intl` says | Every stored amount is a count of those units, and `Intl` disagrees with itself: HUF has 0 decimals in the Docker image and Chrome, 2 in Firefox, Safari and Node up to 24.13. What the browser formats itself (the budget form, the reconcile preview) was a hundredth of the stored amount in Firefox; in Chrome an RSD budget saved unchanged became 100 times as large; and a Node upgrade rescaled every balance (CALC-1). The values are those of ICU 78, which every published image has had, so no amount in a Docker installation changes. An installation that ran on an older Node by hand must rescale five currencies once (`docs/SELF-HOSTING.md`, "Amounts entered on an older Node") | planner |
| **A conversion note says until when a currency is left out** ("before 24 Dec 2026") when an own rate starts inside the period, and the outage note is shown only when a weekday of the shown period has no rates | "Enter a rate for KWD" stayed after the rate had been entered, and one failed request for another month put "Exchange rates could not be updated" on months that were complete (CALC-3, CALC-4) | planner |
| **An outage is described by the days it left without rates** (`DailyRates.unanswered`), not by one flag for the whole answer; a currency left out only because of it is not offered a rate of the user's own | The flag could not tell a year with a gap in the middle from a complete one, so June was converted at January's rate without a word, and October read "No exchange rate for USD" (R2-SRV-1, a fault of the fix for CALC-4) | planner |
| **A next date the user left alone in a rule's edit form is not a change**: the form posts the date it was opened with (`shownNextDate`) | On the day an entry falls due the save itself first makes that entry and moves the rule on; the form's old date then counted as a new schedule and made the entry a second time, or was refused as past (CALC-13). Refusing the save ("the rule changed meanwhile") would have sent the user back for nothing they did | planner |
| **Dates are written with the app's own month names** ("5 Sep 2026"), not the runtime's | `Intl` writes "Sept" in Node, Chrome and Firefox and "Sep" in Safari, which made React discard the server's page there in September (CALC-14) | planner |
| **A CSV row with more cells than the header blocks the import**, also when the extra cell is blank; so do a receiving wallet on an expense or income row and, in a comma-separated file, a whole amount followed by one to three digits, a transfer's received amount included | `12,50` without quotes in a comma-separated file was stored as 12.00 in a category "50" (IMP-2), also in a row no longer than the header (R2-IMP-1), and `49,75` received as 49.00 (R3-1). A cell in quotes is a cell of its own, so a file that quotes everything is not suspected (R3-7). Letting a blank extra cell pass would let through exactly the rows whose note is empty. A real 12 in a category "50" is rare and can be written 12.00, as the app does; a wrong amount shows only to someone who reads the list of new categories. Shorter rows stay fine: spreadsheets leave out the separators after a row's last filled cell | planner |
| **A file whose encoding is not certain is refused**: UTF-8, or UTF-16 with its byte order mark | Excel's plain "CSV" is written in the computer's old code page, which the file does not name; its letters were stored as "�" (IMP-5). A guess would be right for most files and write wrong names for the rest, without a sign | planner |
| **The confirmation imports what the preview read**: the file contents of that moment, and the wallet group it named | A file saved again after it was chosen cannot be read by Chrome or Safari, and the group is a cookie every tab shares, so either could differ from what was confirmed (IMP-6, PAGE-14). The server still validates everything again | planner |
| **Text is brought to what Postgres can hold before it is checked or compared** (`storableText`): a NUL character is left out, half an emoji becomes "�". An email or a sign-in name with a NUL is refused | Postgres refuses a NUL in any text, so such a note passed the import's preview and failed the import, and a form ended in a server error (IMP-8, IMP-11, WEB-4). Nobody types one on purpose, so a message about it would only puzzle | planner |
| **A bulk selection belongs to the list it was made in**: another filter, month or group starts it over (paging keeps "all matching"), and the form posts the group and month its list was shown with; one that cannot be read is refused | The bar went on saying "All 20 matching entries selected" over another list (PAGE-2), and "all matching" was worked out with the group another tab had chosen since, so entries that had never been on screen changed with no way back (PAGE-4) | planner |
| **Other open tabs follow a change of the wallet group** (`BroadcastChannel` in `GroupSwitcher`); a tab that has only followed says nothing | The group is one cookie for every tab and a navigation does not draw the top bar again, so a tab named one group over another's figures (PAGE-7). A cookie per tab would need the group in every URL. The price: a bulk selection in the other tab starts over, and an open row editor closes when its entry is not in the new group | planner |
| **The group's cookie can be read by scripts** and has a new name, `et_wallet_group` | A page that was still loading when another tab changed the group could not hear of it (R2-PAGE-1); now it compares the cookie with the one it was made with. Letting tabs answer each other instead was tried: one change led to two or three refreshes per tab, and now and then to a wrong name. The id of a group is no secret. The old `et_group` was `Secure` over HTTPS and kept for a year, which blocked every choice over plain HTTP (R2-PAGE-7). The price: the group chosen before the update is forgotten once | planner |
| **What a one-click form did is reported from the action's answer, not from an effect** (`useActionDone`) | An action that revalidates brings the refreshed page with its answer, and a row that is gone from it (an archived group, a removed rate, an entry moved to another day) never ran the effect, so nothing was said (PAGE-9, 13, 18) | planner |
| **The filter row shows and builds on the list last asked for** (`useOptimistic`), and the month keys are part of it | Each pick was worked out from the list on screen, so of three quick picks only the last one counted (PAGE-10, 19) | planner |
| **The search box keeps the focus after a search, except on a touch screen** | Outside a field the next letters are page shortcuts, N among them (PAGE-6); on a phone the keyboard would cover the results | planner |
| **The entry form stays as it is when an answer comes, and a save empties only what nobody has changed since**; one save at a time, whichever kind | It was made anew with every answer, which dropped what had been typed meanwhile ("125.50" was stored as 50) and brought a duplicated entry's amount back (FORM-1, 6). With two saves on their way it would be unclear which fields belong to which | planner |
| **A save without an answer is a message on the form, not the error page** (`withLostAnswer`, in `useActionDone` for every form of the signed-in app), and it does not claim that nothing was saved. The page is refreshed once the server answers again | Everything typed was gone with the page (FORM-7, R4-18), and a connection can also break after the server has saved: "Check before you try again" led to a list without the saved entry (R2-FORM-2). An import was even called failed, and trying again adds everything twice when duplicates are not skipped (R4-16). Refreshing at once would end on the browser's error page while there is no connection. Signing in and the buttons without a field keep the error page: nothing typed is lost there but a user ID | planner |
| **An answer that finds the user somewhere else changes nothing there**: a refusal names its entry ("The expense of 12.34 was not saved. …") and takes no focus. It **stands until it is dismissed**: in view at the top of the form, and once that is gone, under its row or over the page (`PageNotices`). There, too, any other form's refusal is said when its row, menu or page has been left | The next entry may be half typed by then. The refusal of the one before looked like one about it, so correcting the amount stored a mix of both (R2-FORM-1, 3, 4). Shown until the next answer only, it stood above the visible part of the form and went with the next save, so that an entry was missing and nobody had been told (R4-2); with the form closed it was said nowhere (R4-4, 5), nor was a password that had not been changed when the page was left at once (R4-17). Bringing the refused values back instead would overwrite what is being typed. The price: the refused entry is typed again, and a message has to be dismissed | planner |
| **A row stays open when something has been typed in it since its save was sent** (`ExpandableRow` compares what its forms hold), and **a field nobody has changed follows the stored value** | Closing dropped what had been typed, and the next letters landed on the page, where N opens the Add dialog (R4-15). A row opened again while its save ran showed the old values, and the next save, of the note say, put the old amount back (R4-1, a fault of the fix for R2-FORM-4). Refusing a save of an entry that has changed meanwhile would need a version in every form and a way to merge | planner |
| **"Today" in a form follows the day** (`useToday`): an Add form that nobody has begun moves on at midnight; one that is half typed, or was sent and not saved, keeps its date and calls it "Yesterday" | A phone brings the app back as it was left the evening before: the form showed "Today" and stored the day before (FORM-27). A begun entry may well be yesterday's, so its date is not changed, only named correctly (R4-3). The rest of the page waits for the next load | planner |
| **Links in the Add dialog take its place in the history** | Next.js brings a dialog back without the page behind it, and the next save ended on an empty Add page (FORM-5). The price: Back no longer opens the dialog again; Add (N) does, with what was typed | planner |
| **What "Manage categories" keeps belongs to one account and to the entry as it was**; a duplicate keeps nothing | A tab's storage outlives signing out (FORM-9), and an old draft put older values back (FORM-10). The price: changes typed into a duplicate are lost on the way to the categories | planner |
| **A form opened for one kind (Expense, Income or Transfer on a wallet page) does not take a draft of another form**; the draft waits for the next plain Add | Pressing "Income" on one wallet showed an old expense of another (R2-FORM-8). Dropping the draft instead would lose what was typed | planner |
| **Text in a field is 16px on touch screens** (`fieldText`), 14px with a mouse | Safari on an iPhone zooms the page in on a focused field with smaller text and leaves it zoomed (A11Y-1). Forbidding zoom in the viewport tag would take it from people who need it | planner |
| **The session cookie has two names**: `et_session` when it is `Secure`, `et_session_http` when it is not; the group's cookie is never `Secure` | A browser that holds a `Secure` cookie refuses a plain one of the same name from the same host, so whoever used `https://nas` could not stay signed in on `http://nas:3000` (WEB-14, WEB-16). Renaming the `Secure` one instead would have left old ones blocking plain HTTP for up to 30 days | planner |
| **A sign-in adds its session only if the password is still the one it checked** (read `FOR SHARE` in that transaction) | A password change signs every other device out, and a sign-in checked just before it survived (WEB-9). The price: signing in waits while an import of the same account is being written, 1.5 s for 20,000 rows | planner |
| **Deleting an account takes the locks of imports and saves first, in their order**: an exception to "retry instead of one lock order" | With the retry alone it took up to five seconds while other tabs were saving, and could fail (WEB-12) | planner |
| *Statement Importer:* **two rows are the same payment by Wise's id, then by the printed balance, then by the count of their day, direction and amount**, those of the same merchant first (`samePayments`) | Claude words a line differently each time, and two equal payments on a day must stay two (STMT-9). Wise prints a payment and its fee as two lines in the PDF and as one amount in the CSV (R2-STMT-7). The price: two photos whose pages share a day can hide a payment, unticked and with the reason next to it | planner |
| *Statement Importer:* **statements that print only the bank and the holder are of one account only while they have the same wallet**; for two statements in one wallet that the page cannot tell to be one account, the card says how many rows they share and nothing is unticked | ING Romania's CSV has no account number, so two accounts hid each other's payments (R2-STMT-2). Unticking by a guess would lose payments without a sign; a doubled one stands in the list (R2-STMT-4) | planner |
| *Statement Importer:* **a pass-through statement of Revolut is a copy when more than half of its payments are in the other statement**; the ones that are not are counted in the note and listed first | One refund, or one payment dated a day apart, brought every payment of the period in twice (R2-STMT-1, a fault of the fix for STMT-2) | planner |
| *Statement Importer:* **"12,000" typed as an amount is refused, not read as 12** | It may be twelve thousand, and the app refuses the text too (STMT-4) | planner |
| *Statement Importer:* **the page keeps its own version of a memory document until its newest write is stored**, and importing a memory file waits for the memory. A deletion that the store refused is the exception: what is stored is listed again | The store answers each write with its state at that moment, without the writes still waiting, which undid later choices (STMT-8, STMT-26). "Forgot everything" would be untrue when some of it is back on the next visit (R2-STMT-10) | planner |
| *Statement Importer:* **rows nobody has decided follow their merchant's rule as it is now**, checked again whenever wallets, lists or the memory change | Rules were looked up once, while a statement was read, so whatever came later was ignored (STMT-14, STMT-27) | planner |
| **CI runs the browser suite in three parts side by side** (Playwright's `--shard`, `.github/workflows/e2e.yml`) | The sweep took the suite from 247 tests to 725. In three parts the check is done in about 6 minutes, as it was before; one job would need about 13 (the parts of the first run added up) and be nearer to its limit of 20 on a slow runner. The price: the browsers are installed and the app is built three times per run | planner |

### Process

| Decision | Why | Decided by |
|---|---|---|
| The main session plans and reviews; implementation is delegated to Opus agents working from `docs/SPEC.md` | The owner asked for this split | owner |
| Tests use synthetic data only; checks against the owner's real Spendee exports during the build ran against an in-memory database, and nothing from them was copied into the repo, tests or fixtures | It is personal financial data | planner |
| *(2026-11-26)* `PRODUCT.md` at the repository root is the short product record that design work reads first: who uses the app, what they do in it, and what it will not become. The users are the owner and their household, each with their own account, all doing the same job (import, review, look back); the main screen is a desktop; entering one entry by hand is the exception. Strangers who self-host are not an audience that design serves today | The owner's answers to the `/impeccable init` interview. It changes what gets design attention: reviewing many imported rows comes before adding one, and desktop layouts come before phone ones (which must still work) | owner |
| *(2026-11-26)* Not decided: whether four interface rules are binding (no UI or chart libraries, a path without JavaScript, English with en-GB dates only, WCAG AA with full keyboard use). `PRODUCT.md` lists them as current practice | The owner was asked and left the question unanswered; most of them were chosen by the planner | open |

---

## Next steps

The to-do list, in the order worth doing (rewritten 2026-11-25, after the round of features that followed v0.1.0:
the account's "today", budgets, repeating entries, reports, tags, reconciliation, filters and bulk edit, the
home-screen install, Firefox / WebKit in the browser suite). Tick or remove an item when it is done; the details of
each gap are under "Known gaps" below.

**Releasing this round** (on `main` since 2026-12-02, as pull request #2)

- [x] The owner reads the branch (and tries it on the demo database, `make demo`, and on their own data, `make personal`), then merges it into `main` (`7769097`).
- [ ] Cut the release (`make release VERSION=0.2.0`; `CHANGELOG.md` "Unreleased" is written). The pushed workflows
  are the first run of the Firefox / WebKit projects on Linux and of the Dependabot config.
- [ ] Upgrade the owner's own instance: `pg_dump` of `expenses` first, then the new image, then check that the
  migrations up to `0007_budgets-recurring-tags` applied.
- [ ] Set the account's time zone under Account settings if it is empty: "today" follows it since this round.

**Deploying to the owner's homelab** (the Compose changes of 2026-12-02 are on `main` since 2026-12-13, as pull request #10;
the stack itself belongs in the homelab's own repository, which is private, so no address of it is written here)

- [x] Merge the branch before cutting `0.2.0` (`8c7bb3f`).
- [ ] Cut `0.2.0` first (the release item above): the homelab pins exact versions, and `0.1.0` has neither these Compose
  changes nor the features since.
- [ ] In the homelab repository: a stack holding `deploy/compose.yaml` of that release tag, unchanged, and a `.env`
  with `EXPENSES_TRACKER_VERSION`, `POSTGRES_VERSION` (an exact `17.x-alpine`), `POSTGRES_PASSWORD`,
  `EXPENSES_TRACKER_PORT` (a free port on that host), `TRUST_PROXY=1`, `COMPOSE_PROFILES=backup-scheduled` and
  `BACKUP_DIR` on the bulk-storage disk; plus its own bookkeeping (deploy mapping, version table, monitor, dashboard).
- [ ] A proxy host in Nginx Proxy Manager (defaults, with a certificate) and a monitor on `/api/health`.
- [ ] Move the data: dump the development database `expenses` while its app is on the released version, copy the
  file into the stack's backup folder, restore it through the backup service (`docs/SELF-HOSTING.md` → "Moving to
  another machine"). The owner does this; an agent does not touch that database.
- [ ] Afterwards: `ALLOW_REGISTRATION=false`, the account's time zone, and the instance on the phone's home screen
  from its new address.

**Statement Importer and the owner's own data** (state on 2026-12-01: the page is published as version 8 from
`tools/statement-importer/index.html`; the owner's importer memory holds 16 account → wallet mappings and about 1 570
merchant rules built from their ledger history; a throwaway database `expenses_scratch_import` on the development
Postgres holds that history plus November 2026 from the 10th, imported through the importer's CSV; it was rebuilt on
2026-12-01 from the converted history files, and the copy from before is `expenses_scratch_import_before`)

- [ ] The owner publishes the page again: what the sweeps of 2026-12-09 and 2026-12-24 fixed is only in the repository.
  First read the live page and merge anything the file lacks, and try a few real Revolut and Wise PDFs in the dev
  harness (STMT-2, STMT-10 and STMT-19 were proved on invented statements).
- [ ] The owner drops the November statements on the live page once more ("Only from" 10 Nov) and confirms it matches
  the local run: every wallet remembered except CHF, nothing needing a choice, 103 rows. Versions 7 and 8 (the Wise PDF
  reader, "Only from" for statements Claude reads, the catch-all fallback) have only run in the dev harness.
- [ ] Decide what goes into the real `expenses` database (`make personal`), and import it there by hand at /data: the
  history (`export-2` has no ING Savings wallet although its README describes one; the older `export` folder has it),
  then the importer's November CSV. The history files say "Eating Out" since 2026-12-01, like the importer's CSV.
- [ ] After that import, three known differences against the banks: the two Bolt rides (2.21 EUR) and the Digi and PPC
  payments (105.78 lei) are counted twice, and 3.74 lei of Revolut savings interest is missing.
- [ ] Read the ING statement PDF ("Extras de cont") in the page: it is the last of the owner's statements that goes
  to Claude, and Claude gives booking dates where the CSV reader gives the day the card was used.
- [ ] Offer Revolut's savings ("Deposit") interest rows.
- [ ] Four of the 92 converted company payments are not pay and may want another category than "Rocket Jump": a
  travel advance (25 Aug 2021), a card top-up into Revolut (4 Aug 2023) and two loan repayments (21 Nov 2022, 5 Nov
  2026). The importer's rule for `S.C. Rocket Jump S.R.L.` will file the next loan repayment under "Rocket Jump" too.
- [ ] The company side of those payments is an expense in "Owner payout": rename it in the files or in the tracker
  if another name is wanted. The older `export` folder was not converted (its transfers are not paired in the
  files), so the conversion is lost if that folder is the one imported.
- [ ] Add the income category "Rocket Jump" in the tracker too (or let the first import create it): loading
  "Wallets & categories" from the tracker into the importer replaces its list, and a list without the category makes
  those rows ask for one.
- [ ] A company statement dropped together with a personal one pairs such a payment as a transfer whatever the rule
  says (pairing only steps aside for a choice made on the page during that visit). If the owner starts dropping the
  Rocket Jump statements too, pairing needs to leave a remembered income rule alone, or skip named wallet pairs.
- [ ] Move the local loop into the repository as a dev tool (the page in the harness on a folder of real statements,
  Haiku through `claude -p`, memory from an exported memory file), without any data.
- [ ] Drop `expenses_scratch_import` and its `scratch` account when the owner is done looking at it, and
  `expenses_scratch_import_before` (the scratch database from before the conversion, same balances) right away.

**Left from the v0.1.0 release**

- [x] The `v0.1.0` workflow run is green and `ghcr.io/xalert/expenses-tracker` carries `0.1.0`, `0.1` and `0`
  (one digest, amd64 and arm64), with an SBOM, provenance and a cosign signature object in the registry (checked
  2026-11-18).
- [ ] Run `cosign verify` on the `0.1.0` image once (`docs/SELF-HOSTING.md`, "Verifying the image"): the signing
  step passed in CI and the signature is in the registry, but it has not been verified from a machine with cosign.

**Before the instance is reachable from the internet** (the owner said on 2026-11-25 that the app is personal-only
for now, so none of this is queued)

- [ ] HTTPS behind a reverse proxy, with `COOKIE_SECURE` and `TRUST_PROXY=1`.
- [ ] `ALLOW_REGISTRATION=false` once the accounts exist.
- [x] Backups that survive a reboot: the `backup-scheduled` service (2026-12-02).
- [ ] The dumps copied off the machine (`BACKUP_DIR` only moves them to another disk of the same one).
- [ ] Security headers (Content-Security-Policy, `frame-ancestors`, Referrer-Policy, HSTS): the app sets none.
- [ ] A second sign-in factor (TOTP or passkeys).

**Checks that need a person or a real device** (see "Not verified")

- [ ] On a real iPhone: the Add sheet's drag-to-close, the "±" toggle keeping the keyboard open, and the app added
  to the home screen (icon, title, status bar, the top bar and Add button in standalone mode). The same install on
  an Android phone.
- [ ] Real Safari and a released Firefox: the suite now runs in Playwright's WebKit and Firefox builds, which found
  two real bugs, but those are not the released browsers.
- [ ] Dark mode and the 375px layouts by eye on the new screens; a screen-reader pass (budget meters, the report
  chart and tables, the tags field, selection mode).
- [ ] The converted views of budgets and reports with live provider rates (every check ran with rates off or with
  manual rates).
- [ ] Weekend-only and holiday-only date ranges against the live Frankfurter API.

**Optional work** (gaps left on purpose; none is queued)

- [ ] Repeating transfers; a rule's upcoming occurrences as "projected" days on the wallet page; tags on rules.
- [ ] Budgets per wallet group, and a history of past budget amounts (a past month is compared with today's).
- [ ] Tags on transfers.
- [ ] A wallet card's "this month" change stopping at today, like the balance next to it.
- [ ] Reports: a yearly export or print view; more than one year back.
- [ ] Statement Importer: pair cross-currency transfers between two statements.
- [ ] Statement Importer: virtualise the review table (slow with a few thousand rows).
- [ ] Statement Importer: a merge option when loading a context file (it replaces the lists today).
- [ ] Statement Importer: account signatures that collide on a card's last four digits.
- [ ] Manual exchange rates in the CSV export (today only in the JSON backup).
- [ ] Typing a date into the date picker.
- [ ] Importing a context file into the app itself.

**Considered on 2026-11-25 and not built** (each needs a decision by the owner first)

- Wallets shared between accounts: the owner said not to build it.
- Splitting one entry across categories: it breaks the rule that an entry has one category, which every report,
  import and export relies on.
- Receipt attachments: needs a decision on where files live (the image holds no data; Postgres or a new volume).
- Category icons (colours were added), and an administrator page (listing users, resetting passwords in the app
  instead of `scripts/reset-password.mjs`).

## Known gaps

### Security and operations

- *(superseded 2026-11-09 by Postgres)* **Migrated accounts are not told their new user ID** other than by the shell after signing in with their email;
  `docs/SELF-HOSTING.md` shows how an administrator can list them.
- *(superseded 2026-11-09 by Postgres)* **Pre-migration copies are never cleaned up**; each one is a full copy of the database in the `/data` volume.
- *(superseded 2026-11-09 by Postgres)* **A migration whose derived user IDs still collide after the `user<id>` fallback** (only possible with contrived
  emails) stops startup; it is rolled back and needs a manual fix of the colliding email before upgrading.
- **Backups are opt-in, and stay on the same machine.** The `backup-scheduled` service dumps every day and
  survives reboots, but only once `COMPOSE_PROFILES=backup-scheduled` is set; `BACKUP_DIR` can put the dumps on
  another disk, copying them off the machine is up to the administrator, nothing reports a schedule that has
  stopped or keeps failing (only its log does), and the app only warns, it does not wait, before migrating
  an existing database. A failing migration rolls back, but the app does not start until it is fixed or the previous
  image is run.

### Features not built

- **An account without a time zone still dates Spendee imports in the browser's zone**, so re-importing from a
  browser in another zone can shift entries near midnight and miss them as duplicates. Accounts get a zone at
  registration or their next sign-in with JavaScript on, so this is left for accounts that never signed in again
  since 2026-11-18, browsers without JavaScript, and browsers whose zone is not an IANA name. Entries imported
  before an account had its zone keep the dates they got then.
- **Tags (2026-11-25): transfers cannot be tagged, repeating rules carry no tags** (only the first entry of an "Add
  with Repeat" gets them). /transactions filters by several tags (any of them; 2026-11-25), but not by "all of them".
  Tags have no colour and no page of their own; the Overview and /reports have no per-tag figures; the old
  `TransactionList` (not the day lists) shows no tags. The Statement Importer does not write the CSV `tags` column.
- **Recurring transfers** *(2026-11-25)*: repeating entries are expenses and income only; a monthly move to savings
  is still entered by hand.
- **A rule's upcoming occurrences are not shown ahead of time** *(2026-11-25)*: the wallet page's "projected" days
  only show entries that exist (future-dated ones); next month's rent from a rule appears only on its date. The
  /recurring list shows each rule's next date.
- **Repeating entries are not in the CSV** *(2026-11-25)*, only in the JSON backup: a CSV moves entries, not rules
  (an exported entry made by a rule imports as a plain entry).
- **No list of a rule's entries** *(2026-11-25)*: /recurring shows how many entries a rule made, but /transactions
  has no filter by rule.
- **Manual exchange rates are not in the CSV** (only in the JSON backup since 2026-11-18): a CSV moves entries, not
  rates. The same holds for budgets and category colours (2026-11-25).
- **Budgets (2026-11-25): no per-group budget, no history, no rollover.** A budget covers every wallet group, so in a
  group scope its progress is hidden rather than shown for that group; changing the amount rewrites past months'
  comparison too; unspent money does not carry over. No notification when a budget is exceeded (the app has no
  notifications), and no budget for income.
- **A budget whose currency's last wallet was deleted** keeps working (its progress converts as usual), but saving it
  again is refused until a wallet in that currency exists or another currency is chosen; the form still shows its
  currency so the user sees why.
- **Category colours are not on transaction rows** (`day-list`, `transaction-list`), nor in the /transactions
  category filter or the dashboard's per-category lists; the dot is on /categories, the entry form's pills and the
  Overview's Budgets card only.
- **An upload without a `Content-Length` header** that exceeds the Server Action limit still gets Next.js's generic
  refusal ("The upload failed…" in the panel); browsers always send the header for a `FormData` body.
- *(superseded 2026-11-09 by Postgres)* **The migration to wallet groups is tested on synthetic databases only**; it has not been run on a copy of the
  real `data/app.db`.

### Rough edges

- **Two currencies' signs and four names differ between browsers** *(2026-12-24)*: SAR (Safari) and XCG (Chrome) are
  written with another sign than the server's, and SLE, XCG, ZWG (Chrome) and GYD (Safari) have another name in the
  currency list. Both come from the runtime's `Intl` data; React replaces the text on load. Amounts are the same
  everywhere. The app's own table of 162 signs and names would be the fix.
- **Audit sweep (2026-12-09), left as they are.**
  - *A lone comma in a three-decimal currency.* "1,500" for KWD, BHD, OMR, JOD, TND or LYD is read as 1.500,
    because a lone comma is always the decimal separator (SPEC "Money"); meant as a thousands separator it is a
    thousandfold error, saved without a warning. For a two-decimal currency the same text is refused. Refusing it for
    three decimals would also refuse a correct "1,500" (one and a half). `tests/audit/CORE-findings.test.ts` pins it.
  - *A CSV transfer between two wallets with the same name and currency.* In a CSV a wallet is its name + currency, so
    the export writes a row from the wallet to itself; the importer refuses the row, and so the file, with a message
    that points to the JSON backup, which carries such accounts. Renaming one wallet before the export also works.
  - *Duplicates are compared with the account, not between the files of one selection*: two overlapping CSVs selected
    together bring the shared rows in twice; imported one after the other they do not. IMPORTING.md says so.
  - *`lastFailureAt` in `src/server/exchange-rates.ts` is one value per process*: a range the provider cannot answer
    stops every fetch for 10 minutes, each time that page is opened. No page asks for a range before the provider's
    first day (1999-01-04) or, since 2026-12-24, after the current UTC day (CALC-15); and a period whose rates are all
    stored no longer shows the outage note (CALC-4).
  - *Without JavaScript, the Categories filter still drops an id it cannot name* when another filter is applied; the
    Tags and Wallet selects keep one as "Unknown …".
  - *Without JavaScript, "+ New category" in the entry form is shown and does nothing*; a category is created on
    /categories ("Manage categories", which keeps no draft then: that needs the scripts too).
  - *Amounts stored above the cap before it existed* (entries, budgets, initial balances) still list, add up and
    export, but the import refuses the backup that holds them (a problem on the row, not a crash); edit them first.
    `tests/audit/SWEEP2-amount-cap.test.ts` pins it. A repeating entry in that state is paused (see the decision).
  - *The 1 MiB limit outside `/data` reads `Content-Length`*: a post that declares none is held only by Next's 65 MB
    limit. Without JavaScript the refusal is a bare line of text; no form of the app can reach that size.
  - *`pg-major-upgrade.sh` rolls back when the final `up -d` fails after the app already started on the new database*
    (another service failing): what the app wrote in that moment stays in the new volume only. Disarming earlier
    would give up the rollback when the app cannot start on the new major, so it stays.

- **Filters and bulk edit (2026-11-25).** Bulk edit has no undo (the confirmation points to the backup) and changes
  only the category and tags: not the wallet, date or note. Tags match "any of", never "all of". Selection is per page:
  ticks are lost when moving to another page or filter (only "Select all N matching" spans pages). The result line
  comes back on a reload of its URL (it lives in `?done=`). Without JavaScript, "Select all shown" / "Clear" are links
  that reload the page (ticks made before are replaced), and all three action fields show at once. Below `sm` the bar
  is not sticky: after ticking rows far down the list one scrolls back up to Apply. The amount range cannot say "in
  EUR only" (combine it with the Wallet filter).

- *(2026-12-24)* **A session that ends while an entry is being typed** leads to the sign-in page, and the entry is gone.
- *(2026-12-24)* **When a save moves a row to another day, what was typed in the row meanwhile is gone**: the row is a new one
  there. A notice over the page (`PageNotices`) is behind the scrim of an open dialog until that is closed.
- *(2026-12-24)* **After some buttons the keyboard focus falls to the page** (Save and Remove on /rates, Pause and Resume on
  /recurring, Unarchive, the profile, a wrong password): the button is disabled, or its form made anew, while the action
  runs. The outcome is read out and Tab goes on in the same form. Keeping such a button focusable (`aria-disabled`) in
  `Button` would fix most of them at once; it changes how every form of the app guards against a double press.
- *(2026-12-24)* **An account with more than 10,000 tags cannot import its own backup** (`BACKUP_LIMITS` in
  `src/lib/backup-format.ts`; the preview says so). More small things that the sweep saw and left are listed at the end of
  its report (`docs/audits/2026-12-24-bug-sweep.md`, "Seen and left").
- *(2026-12-24)* **An unquoted thousands comma in a currency without decimals**, in a CSV row as long as the header:
  `…,JPY,1,600,…` is read as ¥1 in a category "600", as it has to be for the app's own export of such an entry. The
  preview lists "600" under the new categories. With decimals to write, or in a shorter row, it is refused (R2-IMP-1).
- *(2026-12-24)* **Tags with letters that JavaScript and Postgres lower-case differently** (İ; a Greek Σ at the end of a
  word). The database's `lower()` says which names are one tag, and an import follows it. The pure rules in
  `src/lib/tags.ts` use `toLowerCase`: an entry given both "ΦΟΡΟΣ" and "φορος", two tags to the database, keeps only the
  first, and the entry form announces "İZİN" as a new tag when the save will use "izin". Wallet, category and group names
  are compared in JavaScript everywhere, so they agree with themselves.
- Without JavaScript the no-JS month select covers 24 months back and one ahead (plus the month in view); older
  months are reached with ‹.
- The day-strip bars themselves stay about 10px wide at 375px (the hit areas now touch and are 48px tall); the
  "Pick a day" calendar is the 44px path on phones.
- **On phones the Add dialog does not put focus in the amount when it opens**; `Dialog` focuses its panel there, so
  it takes Tab (✕, the type switch, then the amount). From `sm` up the amount (`data-autofocus`) is focused.
  Deliberate: auto-focusing on a phone would open the keyboard over half the bottom sheet.
- **A save from the Add dialog revalidates every page** (`revalidatePath("/", "layout")`) rather than the few the
  full-page form revalidates: the dialog can sit over any page.
- **Unexplained `next dev` reload loop seen while verifying step 1:** in the real checkout the dev server several
  times got into a state where every load of some page logged "Compiled in 1ms" and the browser reloaded endlessly
  (Fast Refresh). Restarting it cleared it for a while. The same tree copied to another folder, and `HEAD` copied
  the same way, never did it over the same page sequence, and `next start` never did. Suspected: other processes
  touching the checkout at the time (a parallel agent, a `next build` / `next typegen` in the same folder); not
  confirmed. If it shows up again, restart `npm run dev`.
- A date cannot be typed into the date picker (see Interface decisions); it is mouse/touch or keyboard navigation only.
- *(2026-11-25)* **A rule paused by hand keeps showing the archive reason** once its wallet or category is archived
  later (the reason is worked out at read time, not stored), and a rule paused because of an archive shows plain
  "Paused" after unarchiving.
- *(2026-11-25)* On the repeating-entry edit page at 375px a large amount is cut off in the amount box (the
  `BigAmount` box shares the row with "EUR · into ING Current"); the value is intact and scrolls in the input. Same
  component as the Add form.
- *(2026-11-25)* A rule whose wallet is created archived by a backup import is created as given; it pauses itself at
  its next due date rather than being refused at import.
- **A wallet's "this month" change counts this month's future-dated entries (2026-11-25).** On a /wallets card and
  in the Overview's Wallets card the change is `getWalletMonth().inMinor − outMinor` for the whole month (a month
  figure), while the balance beside it stops at today; with an entry dated later this month, the opening balance
  plus the change is not the balance shown (the sparkline stops at today). Left as it is: the brief kept month
  figures unchanged.
- **Reconcile without JavaScript** can only use today's date (the date picker needs scripts), and the ⋯ menu that
  leads to it needs scripts too: `/wallets/<id>?reconcile=1` works without them.
- **The reconcile row lock covers two reconciliations only:** an ordinary new entry (`createTransaction`) does not lock
  the wallet row, so one saved in the same instant can land between the balance read and the adjustment.
- **/reports below `sm`** shows the month-by-month net as bars only, without figures (see the Reports decisions), and
  the chart's columns are about 28px wide: the month links are full-height columns, so they are wide enough to
  tap but narrower than 44px. The category tables need sideways scrolling for most months.
- **/reports has no yearly export or print view**, and no comparison beyond the previous year (no multi-year trend).
- **A cell link on /reports with "All in" counts converted amounts, but the /transactions list it opens shows each
  entry in its own currency**, so the list's sum can differ from the cell for a category with entries in several
  currencies.

### Statement importer gaps

- **From the audit sweep (2026-12-09), not fixed:** no warning when the CSV goes over the app's 50,000-row import
  limit; Wise and Revolut PDF amounts without decimals are not read (`WISE_NUM`, `revMoney` need two decimals), and
  the Wise conversion wording for a zero-decimal currency ("Converted 100.00 EUR to 16,000 JPY") is assumed, not
  taken from a real export; the ING Business foreign amount and a Wise PDF page break inside a row are unchecked;
  `exportItems` / `buildCsv` throw on a row with no category (the page blocks the download first).
- **The published page lags the repository:** what the sweeps of 2026-12-09 and 2026-12-24 fixed is in the repository
  only until the artifact is published again. Before that, the Wise PDF and Revolut readers should see a few real PDFs
  (next gap).

- **The readers of the banks' own formats (ING Romania, ING Business, Wise CSV and PDF, Revolut PDF) are tested on
  invented statements only.** On the owner's November 2026 Wise PDFs (80 rows in three statements) the running balance
  added up at every step. What the sweep of 2026-12-24 changed in the Wise PDF and Revolut readers (which line dates a
  payment, which Revolut statement is a copy, what a move into a pocket is, the lines that follow a page break) has not
  been tried on a real PDF.
- **An ING Business file that holds several accounts is booked to the first one**, in one wallet.
- **A photo of a Wise statement has no transaction ids**, so a payment whose fee stands on a line of its own there is
  offered next to the CSV's (one amount). Not known: whether Wise's CSV and PDF give the same day to a payment made
  around midnight; if they do not, it is offered twice.
- **A rule's older document that the store refuses to delete** (one written before rules had a direction, or one that an
  imported memory file replaces) brings the old rule back on the next visit, as does a refused write of one of several
  packs for the rules in it.
- **"Not a transfer" on a row that a remembered rule made a transfer only splits the pair**: the row stays a transfer
  to the rule's wallet until its type is changed.
- **A local loop on real statements exists only as a one-off script** (2026-12-01): the page in the dev harness, the
  owner's memory seeded into the mock db, the real files set on the file input, and Haiku answered through the
  `claude -p` CLI with answers cached by prompt. It is not in the repository (it was written around real data).
- **The page in a real browser is checked by hand**: `npm test` runs its script with fake elements, database and Claude
  (`tests/audit/IMPORTER-page.test.ts`, `S24-STMT-*.test.ts`); layout, focus, drag-and-drop, the clipboard and downloads
  are only seen in the dev harness (last walkthrough 2026-12-01; its self-checks in three engines 2026-12-24).
- **Why the page once looked stuck on a full history is not known** (2026-12-01, ~24 000 rows without "Only from").
  Pairing across currencies was quadratic and is now linear; the other suspect is the categorisation of thousands of
  merchants (150 per Claude call, one call at a time), which only shows a counter.
- **A queued memory write that is refused for rate (`resource_exhausted`) is dropped**, with a note; a long run of
  confirmations at one export can therefore lose some. Imports no longer do this (packs).
- **Same-wallet moves are only recognised when a statement gives the holder's name** (statements Claude reads, the
  ING Romania CSV and the Wise PDF). With only Wise CSV and Revolut PDF dropped, no holder is known and the two rows
  go to Claude.
- **A statement Claude reads carries the bank's booking dates**, where the ING Romania CSV reader uses the day the card
  was used. With "Only from", a card payment made before the date and booked after it is then imported although the
  balance the owner started from already counted it (two such rows, 105.78 lei, on the owner's November 2026 run).
- **Revolut savings ("Deposit") rows are not offered**, so the interest on them is missing from the import (3.74 lei
  on the same run).
- **Account signatures can collide** when the only identifier is a card's last four digits (two cards ending in the
  same digits at different banks share a remembered wallet).
- **Merchant keys are coarse**: a generic merchant such as "Transfer intern" shares one rule for every internal
  transfer, so its remembered wallet can be wrong for some rows. A rule also does not know the wallet it is applied
  to: `WISE EUROPE` coming in is "Rocket Jump" income on the owner's personal account and would be pre-selected as
  that on the Rocket Jump ING statement too, where it is the company's own Wise account topping up (2026-12-01).
- **Claude's suggestions change between runs** (2026-12-01): on the owner's November statements, a second run whose
  prompt differed in three example lines gave another category on 14 of the 40 rows Claude categorises (9 best
  guesses instead of 17). The rows, wallets, amounts and every remembered category were the same.
- **Cross-currency transfers are paired only when a statement prints the other side's amount** (Wise conversions,
  Revolut exchanges); otherwise mark one side as a transfer (entering the other amount) and untick the other.
- **The CSV is only as good as the extraction.** Haiku can misread amounts or dates; the page validates the shape,
  not the truth. Totals per wallet are shown for a check against the statement.
- A PDF page with little text is treated as a scan, so a mostly-blank text page is sent as an image.
- The review table is not virtualised; a few thousand rows re-render slowly on every change.
- Memory's "last used" is only written on export, and "Forget everything" deletes documents one write at a time.
- Loading a context file **replaces** the lists; there is no merge option (typed-in entries the file lacks are
  named in the preview, then removed). The app itself cannot import a context file (the zod schema exists for
  when it does).

### Not verified

- **Audit sweep fixes (2026-12-09).** Checked on Docker Desktop on macOS (arm64), under a throwaway project name with
  the published `sha-164fb53` app image and `COMPOSE_PROFILES=backup-scheduled`: `deploy/pg-major-upgrade.sh --yes 18`
  from PostgreSQL 17.11 to 18.7 with the dump written, checked and read back through the `backup` container (row
  counts equal, app healthy, the scheduled backup moved to the new image and its first dump kept by the new `prune`).
  Not checked: the same on Linux with a root-owned backup folder, which is the case the change is for (macOS creates
  the folder as the user); the script's failure paths on real Docker (they ran against a stub `docker` only).

- **Homelab-ready Compose changes (2026-12-02).** Checked, on Docker 29.10 / Compose 5.8 on macOS, with
  `deploy/compose.yaml` unchanged and a `.env` (the published `sha-164fb53` image, `postgres:17.12-alpine`, a loopback
  port, `COMPOSE_PROFILES=backup-scheduled`, an absolute `BACKUP_DIR`, `BACKUP_KEEP=3`), under another project name:
  both files with `docker compose config`; a plain `up -d` starting the three services on the pinned images; the
  scheduled dump at start, one-shot `run --rm backup` next to it and the pruning; the scheduled container restarted
  by Docker after its process ended, waiting without failing while the database was down, dumping once it was up,
  and stopping at once during that wait; turning the schedule off (`rm -sf`) and on again; a restore and a listing
  through the backup service; `pg-major-upgrade.sh` 17 → 18 with the schedule running (stopped, moved to the new
  image, started, first dump with `pg_dump` 18); the override text on bash 3.2 with and without the scheduled
  service. Moving: the demo database dumped from the development container, restored into a database started
  alone, signed in with the demo account; a `0.1.0` dump restored the same way (migration `0007` applied, healthy)
  and over a database the newer app had already run on (fails on `budgets_id_seq`, as the docs now warn). Behind
  nginx 1.29 with the directives of Nginx Proxy Manager 2.17.0's templates (the `$forward_host` map,
  `X-Forwarded-Proto`, the appended `X-Forwarded-For`, 2000 MB bodies) plus `proxy_request_buffering off` and
  `proxy_max_temp_file_size 0`, over TLS and HTTP/2, in Chromium: register, a `Secure` session cookie, preview and
  import of a 4.6 MB file with 40,000 rows, sign out and in. Not checked: Nginx Proxy Manager itself; a real
  reboot and a Docker daemon restart; an unprivileged LXC, where the dumps' owner and a `BACKUP_DIR` on a
  bind-mounted dataset behave as that host maps them; Docker 28 and older Compose versions (the files use a YAML
  anchor and merge keys, which Compose has long read); the scheduled service over days (only its first cycles ran);
  the over-limit upload's `413` through the proxy (the browser refuses a file over 5 MB before sending it); the
  move with the owner's real data.
  *After the review of the same day* (two throwaway stacks, same images): no dump and no pruning with no `users`
  table and with an empty one, in both services; a dump once an account exists; no second dump on a restart inside
  the interval, and one at start when the newest file is older than the interval or dated in the future; a stop
  during an 8-second dump returning in 0.1 s with no `.partial` left; an hour-old `.partial` removed and a fresh one
  kept; the 10-minute retry line with the database down and, with the constants shortened in a scratch copy, the
  fallback after 6 failures; `BACKUP_INTERVAL_HOURS=abc` and `BACKUP_KEEP=ten` leaving the container up with
  warnings and nothing pruned; the restore and moving steps with the schedule on and off; the upgrade script
  17 → 18 again, its recovery when `docker stop` fails (a fake `docker` in `PATH`) and when the container has gone;
  a bare `BACKUP_DIR` (refused with the schedule on, a named volume with it off); a digest in `POSTGRES_VERSION`.
  *After the second review* (two more throwaway stacks): a written dump counted as written, with one warning, when
  an old dump cannot be removed (a read-only bind mount of that file), in both services; a failing rename (a stub
  `mv`) leaving no unfinished file and a later stop not claiming a dump was running; two runs in the same second
  (a stub `date`) writing two unfinished files and leaving one dump that `pg_restore` reads; unfinished files an
  hour old removed in the new and the old naming. The upgrade script with a fake `docker` in `PATH` failing one
  chosen call, under bash 3.2 and 5.3: the old script left the override in place and the app stopped at every
  point tried; the new one printed the FAILED line once, moved the override aside and had the database, the app
  and the scheduled backup running on 17 again after a failed stop, dump, `pg_restore --list`, row count, start
  of the new server, restore and final start, and said so when the recovery's own start failed; failures before
  step 2 change nothing; the happy path 17 → 18 again.
  Not checked: the real 10-minute and 24-hour waits (only the log lines and the shortened copy); that the
  official image's tags are rebuilt as the guide says (not watched happening); a real `up --wait` timeout or
  `pg_restore` error (simulated by the fake `docker`); Ctrl-C in the middle of the upgrade script (the trap
  mechanism alone was run with INT and TERM under both bashes: the recovery runs); the upgrade script with
  `docker-compose.yml`.

- **Moving several wallets into a group (2026-12-01).** Checked: service tests (`tests/wallet-groups.test.ts`: several
  moved, only changed rows counted, all or nothing on a missing or foreign wallet, foreign and archived target group,
  archived wallet, out of an archived group, empty / bad / duplicate / over-limit ids, `createWalletGroup` with
  `walletIds` and that a bad id creates no group), the actions (`tests/wallet-actions.test.ts`), a render test of the
  checklists (`tests/wallet-group-order.test.tsx`) and `e2e/wallets.spec.ts` (create a group with two wallets ticked,
  move one into it from its row, and the new-group form without JavaScript). Not checked: a screen reader on the
  checklists and the status line; an account with many wallets (the list scrolls inside a fixed height); "Move wallets
  here" without JavaScript (a group's row only opens with it).

- **Filters and bulk edit (2026-11-25).** Checked: service tests on PGlite (`tests/transaction-filters.test.ts`,
  `tests/bulk.test.ts`: each filter alone and combined, EUR / JPY / KWD, the search over category and tag names, day
  totals, strip, CSV export; every bulk action by ids and by filters, transfers, the tag limit, archived category,
  another user's ids, the 2,000 bound, a forced mid-way failure rolled back), the action (`tests/bulk-actions.test.ts`)
  and render / helper tests (`tests/bulk-ui.test.tsx`); `e2e/bulk.spec.ts` in all five projects (two categories +
  amount, select and set category with the result line, "Select all N matching" + delete with the confirmation, the
  no-JavaScript tick-and-delete, Duplicate); screenshots of the category and amount panels, the amount error, selection
  mode, the delete confirmation and the result line at 375px and 1280px in light and dark, looked at by eye. Not
  checked: a screen reader on the multi-select listbox (`aria-multiselectable` with link options) and the live count in
  the bar; the query time of the amount `CASE` and the search's `exists` subqueries on a large account (no index added);
  a no-JS "Select all N matching"; bulk edits racing an edit of the same rows in another tab beyond the row locks.
- **Tags (2026-11-25).** Checked: service, import / export, action and render tests on PGlite; `e2e/tags.spec.ts` in
  all five projects (Chromium, Firefox, WebKit desktop; Chromium and WebKit phone), including the no-JS form;
  screenshots of the Add dialog with the Tags field, the day list with pills, the Tag chip, a filtered list and the
  Tags card at 375px and 1280px in light and dark, looked at by eye. Not checked: a screen reader on the suggestion
  pills and the row names ("Tags: …"), a real phone keyboard over the Add sheet while the suggestions open, and the
  query time of the tag filter on a large account.

- **/reports month view (2026-12-02).** Checked: service tests on PGlite (`getMonthReport`: one currency, converted
  with a missing currency, wallet groups with an archived group and a cross-group transfer, archived wallet and
  category, future-dated entries, the month-end clamp, January against December, validation, another user's data, one
  query), helper and render tests (`tests/reports.test.ts`, `tests/category-split.test.ts`, `tests/reports-ui.test.tsx`)
  and `e2e/reports.spec.ts` + `e2e/layout.spec.ts` + `e2e/categories.spec.ts` in Chromium desktop and phone (Firefox and
  WebKit were not installed on the machine, so those projects did not run); screenshots of the month view at 1280px in
  light and dark and of the open dropdown, looked at by eye; by the planner on the demo database (a production build):
  the month view at 1440px and 375px in both themes, the current month, a selected group through a group pill, and the
  open dropdown in both views. Not checked: a screen reader on the fold's `<summary>` (it carries an `aria-label`) and the group pills,
  keyboard use of the dropdown's "Whole year" in a real browser.
- **/reports (2026-11-25).** Checked: service and render tests on PGlite, `e2e/reports.spec.ts` and
  `e2e/layout.spec.ts` (headless Chromium, 375px and 1280px, both schemes, manual rates only), screenshots at 375px
  and 1280px in light and dark of a full past year, the partial current year and an empty year, looked at by eye.
  One live request to Frankfurter for a 23-month range came back with every business day. Not checked: the page
  converting with the live provider in the browser (the e2e server runs with `EXCHANGE_RATES=false`), a screen
  reader on the chart and the tables, Safari / Firefox (sticky table column), and the query time on a large real
  account.

- **End-to-end browser suite (2026-11-18, three engines since 2026-11-25): what it does and does not cover.** `e2e/`
  (Playwright, production build, throwaway Postgres, `make test-e2e`; run twice in a row, all passing) now checks in
  a real browser what the entries below list as covered. Since 2026-11-25 every desktop test also runs in
  Playwright's Firefox and WebKit, and every phone test in WebKit (all passing in two full runs in a row and one with
  CI's settings, on macOS arm64; the Linux builds CI uses have not been run here). These are Playwright's headless
  builds of the engines, not a released Firefox or Safari: no Safari on a Mac or iPhone, no iOS (the
  `phone-webkit` project is desktop WebKit with a 375px touch viewport, not Mobile Safari's keyboard, gestures or
  viewport behaviour), no Firefox on Android, no real
  touch device (the phone projects emulate a 375px touch viewport), no screen reader (announcements and labels are
  checked through the accessibility tree, not heard), no real clipboard, file picker (files are set on the input) or
  password manager, and the 375px / dark-mode checks are for sideways overflow and the scheme's background, not a
  visual review.
- **Exchange rates in the database, manual rates and the converted strip / categories (2026-11-18).** A manual rate
  entered on `/rates` feeding the "All in" views of Overview (total and month spending, "EUR only"), Transactions
  and Categories with `EXCHANGE_RATES=false`, and its removal, are covered by `e2e/rates.spec.ts`; `/rates` at
  375px in both schemes by `e2e/layout.spec.ts`. Not tried against the live Frankfurter API: that a range made only
  of weekend days or holidays comes back as an empty `rates` object or as the previous business day (both are
  accepted), and the size of a long range response. Not checked in a browser: the date picker inside several forms
  on one page, the notes under the day strip and above the split card, and the Overview's past-month Wallets card.
  The `0005_exchange-rates` migration ran on PGlite, the e2e suite's empty Postgres 17 and a populated Postgres 17 (see "Operations on real Postgres 17 and Docker" below).

- **The /transactions and wallet-page fixes of 2026-11-18.** Focus moving into an opened row's form, back to the
  row on Escape, and after a Delete / a Save that moves the entry to another month to the next row, the previous
  row or the list heading; the `<noscript>` filter form with scripts off (the chips hidden, empty fields dropped);
  clean URLs for an empty `q=`; the "Pick a day" calendar at 375px (44px targets, inside the viewport); the wallet
  page's "Balance after" and projected "· projected" day headers: covered by `e2e/transactions.spec.ts` and
  `e2e/wallets.spec.ts`. Not checked: the announcement being read by a screen reader, and the cap pill colours by
  eye in both themes.
- **Entry form, dialogs and pickers gap fixes (2026-11-18).** The popover flipping above near the bottom of the
  viewport and re-placing on scroll, staying inside the Add sheet at 375px, the date picker's "Back to days" and
  Escape focus, "+ New category" end to end (typed values kept, a duplicate refused in place, Escape closing only
  the field), the "Manage categories" draft round trip in the dialog and on the full page, the amount / note
  surviving a Transfer ↔ Expense switch, and adding an expense / income / transfer through the N shortcut's dialog
  and the full page: covered by `e2e/entries.spec.ts` (which found the picker bug noted in the Interface table).
  Not checked: the sheet's drag-to-close on a real touch screen (iOS Safari's own gestures, the slide-out timing,
  reduced motion) and the "±" toggle keeping the iOS keyboard open, which need a real iPhone.
- **Accounts and security (2026-11-18).** Profile editing with the account menu showing the new name, the
  per-device Sign out, account deletion with the redirect to `/login?deleted=1` and its notice, the sign-in limit's
  message after five failures, and the four `/account` cards at 375px in both schemes: covered by
  `e2e/account.spec.ts`, `e2e/auth.spec.ts` and `e2e/layout.spec.ts`. `src/proxy.ts` on the standalone server: the
  oversized-import refusal reaching the import panel as the app's message is covered by `e2e/import.spec.ts`. Checked on 2026-11-18 (see "Operations on real Postgres 17 and Docker" below): the host check behind real
  proxies (the 403 answers seen with a script), `x-forwarded-for` behind Caddy and nginx, the reset script in a
  built image and `0002_lower-unique-users` on a populated Postgres 17. Not checked: the hydrated Next.js client
  showing the 403 text through `src/app/error.tsx`, and `src/proxy.ts` under `next dev` behind a proxy.
- **Category kind change, archive and removal into a new category (2026-11-18).** The row moving to the other card
  with focus on it after a kind change, archive / unarchive (the "Archived · N" list, the entry form leaving it out,
  the inline editor showing "Food (archived)"), and a refused removal into a new category keeping "A new …
  category" and its name: covered by `e2e/categories.spec.ts` (which found the select bug noted in the Categories
  table); the page at 375px by `e2e/layout.spec.ts`. Not checked: the `FOR UPDATE` / `FOR SHARE` pair with two real
  concurrent connections.

- **Devices list, `TRUST_PROXY`, scheduled backups and the demo wrapper (2026-11-18).** The Devices card (two
  sessions with real user-agent strings, "This device", the per-row Sign out signing the other browser out) is
  covered by `e2e/account.spec.ts`, at 375px in both schemes by `e2e/layout.spec.ts`. Checked on 2026-11-18 (see "Operations on real Postgres 17 and Docker" below): the `0006_sessions-devices`
  migration with existing sessions, `last_used_at` advancing on a running server, `TRUST_PROXY=1` behind Caddy and
  nginx, the backup loop in `postgres:17-alpine`, and `dev:demo` / `demo:reset` on macOS. Not checked: the per-row
  pending state, Traefik, and the wrapper on Windows `cmd`.
- **Leftover data and UI gaps (2026-11-18).** The kind change's focus landing on the moved row and the archived
  group's Edit toggle and form inside the closed `<details>` (focus into the name, back to the toggle) are covered
  by `e2e/categories.spec.ts` and `e2e/wallets.spec.ts`; the import of a CSV with wallet and archived-category rows
  by `e2e/import.spec.ts`. Not checked: the announcement being read, the no-JS Month link jumping to the select
  (fragment navigation scrolls to it but does not focus it in every browser), and the Statement Importer change in
  the published artifact (only through `tests/statement-importer-csv.test.ts`).
- **Account time zone (2026-11-18).** The hidden field filled after hydration on `/register` and surviving a refused
  submit (it did not: fixed, see the Accounts table), the zone reaching the new account, and the grouped select on
  `/account` saving a zone: covered by `e2e/auth.spec.ts` and `e2e/account.spec.ts`; `/account` at 375px in both
  schemes by `e2e/layout.spec.ts`. Not checked: iOS / Android pickers, type-to-search in the select, and the import
  notice text in the panel. The `0004_account-time-zone` migration ran on PGlite, the e2e suite's empty Postgres
  and a populated Postgres 17 (see "Operations on real Postgres 17 and Docker" below). The zone list and canonical spellings come from Node 24's ICU; another Node / ICU version may spell a few
  zones differently (`Europe/Kiev` vs `Europe/Kyiv`): a stored zone the runtime does not know counts as not set, and
  the select shows a stored zone that is missing from its list as an extra option.
- **Password change (2026-11-17).** The account menu's "Account settings" link closing the popover, the form
  clearing after success, another signed-in browser being sent to `/login` while this one stays, and the new
  password signing in: covered by `e2e/account.spec.ts`. Not checked: a password manager picking up the new
  password (Playwright's browsers have none).
- **Postgres deployment, partly verified (2026-11-09).** Checked: the image built locally (arm64, Docker Desktop)
  and run through `deploy/compose.yaml` with no `.env` and an empty volume — `db` healthy, migrations applied (7
  tables), `/api/health`, `/login`, `/register` 200; register, create a KWD wallet, add an expense, see the 9.250
  balance, find it with `q=CAFÉ`, download the backup, all as no-JS form posts; then the documented `pg_dump` and
  `pg_restore --clean --if-exists` round trip restored a deleted row with the app healthy afterwards. Not checked:
  the amd64 image, the GitHub Actions run, `docker-compose.yml` (source build) end to end (both checked on
  2026-11-18), `compose.dev.yaml` with `npm run db:up` (not started, to keep agents off the dev volume), a JSON backup from an old SQLite
  instance imported into the new version, and the app in a browser with JavaScript. (The GitHub Actions run and the
  Postgres major upgrade were checked later; see the entries below.)
- **Month stepper on /transactions** (arrows joined to the Month chip, the end-of-list month row, "This month", `[` / `]` / `T`) was
  covered by tests (static markup, the key predicate) and typecheck / lint only; not checked in a browser: the look
  at 375px (chip wrapping, the 44px arrows), the hover tint in dark mode, and the keys against a real open dialog
  or edit row.

- **Wallet groups interface (step 2)** was covered by tests (render to static markup, actions with mocked Next APIs)
  and typecheck / lint only; it was not exercised in a browser. Unchecked there: the switcher's submit on change and
  its look at 375px (top bar width with a long group name; the select is capped at `max-w-44`), the no-JS "Go"
  button, focus after a group rename / delete, the `<optgroup>` pickers on a real phone, and the Overview with the
  group name in the heading.

- **Wallet group order, colour and archive.** Move up / down (also at 375px), recolouring, archiving into the
  closed "Archived groups" section, renaming there and unarchiving: covered by `e2e/wallets.spec.ts`; the group
  switcher scoping the Overview too. Not checked: the colour dots by eye in both themes, the colour radios' focus
  ring (`has-focus-visible`), the no-JS Move submit, and the `0001` migration on the real development database (it ran on a populated
  Postgres 17 on 2026-11-18: positions came out by name ignoring case, then id).

- **Bind mounts on a real Linux host.** The "folder must be owned by uid 1000" failure and its fixes were only
  simulated on Docker Desktop.
- **`COOKIE_SECURE=true` over plain HTTP** was checked with curl and scripts (the `Secure` flag per mode, behind
  Caddy and nginx, 2026-11-18), not a browser: that the browser then drops the cookie is documented, not observed.
- **The amd64 image** was built and run under emulation only (last on 2026-11-18: `docker build --platform
  linux/amd64`, `process.arch` x64, health and the no-JS flow through `deploy/compose.yaml`); never on an amd64 host.
- **The GitHub Actions workflow has run, but not its newest steps.** Runs on `main` (push, 2026-11-17) and on pull
  requests succeeded (`gh run list`), and the workflow passes actionlint (with shellcheck, 2026-11-18). The SBOM /
  provenance attestations and the cosign signing step added on 2026-11-18 have not run yet, so neither the
  `cosign verify` nor the `imagetools inspect` command in `docs/SELF-HOSTING.md` has been tried against a real
  image. Whether the GHCR package is public was not checked.
- **Operations on real Postgres 17 and Docker (2026-11-18), Docker Desktop on macOS (arm64), throwaway Compose
  projects, no-JS form posts by script (multipart, the browser's `Origin`, cookies kept).** Checked:
  - *Migrations.* All of `drizzle/` on an empty `postgres:17-alpine` ("Empty database: applying 7 migration(s)",
    10 tables). Upgrade: only `0000_init` applied through drizzle's migrator (the image with `MIGRATIONS_DIR`
    pointing at a copy of the folder whose journal stops at 0000), then filled by SQL with 3 users (mixed-case
    emails such as `Ana.Smith@Example.COM`), 4 sessions (one with a known token, one expired), 5 wallet groups,
    5 wallets (EUR / KWD / JPY, one archived), 6 categories, 366 transactions, 2 transfers (one cross-currency);
    then the current image started on it: the `[db] WARNING: applying 6 pending migration(s) …` line, 7 rows in
    `drizzle.__drizzle_migrations`, every row count and the amount sum unchanged, group positions per user by
    `lower(name)` then id (`archive` 1, `Business` 2, `personal` 3), every session's `last_used_at = created_at`,
    the `lower()` unique indexes present. The old session cookie still signed in, and its `last_used_at` advanced
    on that request; sign-in by lower-cased and upper-cased email and by user ID with the old passwords worked; the
    KWD balance was right (8.308). A database with two emails differing only in case (only possible by editing rows
    by hand: every version stored them lower-cased) makes `0002` fail: health answers 503, the log names
    `users_email_lower_uq` and the duplicated key, and the whole upgrade is rolled back (still one migration
    recorded, no new columns).
  - *Compose files with an empty volume.* `deploy/compose.yaml` (the locally built image via
    `EXPENSES_TRACKER_IMAGE` / `_VERSION`) and `docker-compose.yml` with `--build` (image tag and host port
    changed in an override): health, register, sign-out, sign in, a KWD wallet, an expense, balance 9.250,
    `q=CAFÉ`, the JSON backup download. The app runs as `node`.
  - *Password reset in the image.* `docker compose exec expenses-tracker node scripts/reset-password.mjs <email>`
    printed a password and deleted 2 sessions; `printf … | docker compose exec -T expenses-tracker … --stdin`
    (trailing newline dropped) likewise; a short password and an unknown user exit 1; sign-in with the new password
    worked, with the old one refused. The `--stdin` line in `docs/SELF-HOSTING.md` and the script's header named a
    service `app` that does not exist ("service "app" is not running"); fixed to `expenses-tracker`.
  - *Backup service.* `docker compose run --rm backup` (dumps mode 600, `BACKUP_KEEP=2` pruning); the loop with
    `BACKUP_INTERVAL_HOURS=1` through `--profile backup up -d backup` in the real busybox `sh`: one backup and
    prune, then `stop` took 0.13 s with exit code 0 (the trap works; `sleep` is a separate process). Several
    iterations were run with a `sleep` shim on `PATH` (one hour = 3 s): backups and pruning each round, the
    database stopped for two rounds ("Backup failed; trying again in 1 h.", no `.partial` left behind), then
    successful again. One dump restored with `pg_restore` into a scratch database: same row counts.
  - *Reverse proxies* (`TRUST_PROXY=1`): Caddy (`reverse_proxy app:3000`, HTTP and `tls internal` HTTPS) and nginx
    (the documented snippet). Sign-in and the whole flow work through both. Per-address limit: 30 failed sign-ins
    with distinct identifiers and a random forged `X-Forwarded-For` each, then the right password for another
    account is refused ("Too many sign-in attempts…"), while the same sign-in from another container (another
    address) succeeds; Caddy replaces the forged header, nginx appends to it (its log shows the forged value) and
    the app takes the right-most hop. Misconfigured nginx (no `proxy_set_header`, so `Host: app:3000`): the no-JS
    post gets the 403 HTML page, a `Next-Action` post the 403 `text/plain` message, and the log the
    `[origin-check] Refused a form post to /login …` line. The documented nginx line `proxy_set_header Host $host`
    does the same on a non-default port (Origin `localhost:3108`, host `localhost`); the snippet now uses
    `$http_host`. Uploads: a 7 MB `previewImportAction` POST through Caddy gets the app's 413 with
    `IMPORT_TOO_LARGE_MESSAGE`; through nginx with `client_max_body_size 6m` it gets nginx's own 413 HTML page
    (the panel refuses more than 5 MB before uploading, so a browser does not send one); 5.5 MB reaches the action.
  - *`COOKIE_SECURE`*: `auto` marks the cookie `Secure` only through Caddy's HTTPS (and directly at the app with a
    client-sent `X-Forwarded-Proto: https`); a client's forged `X-Forwarded-Proto: https` through Caddy or nginx
    over HTTP is overwritten by the proxy, so no `Secure`. `true`: always `Secure`; `false`: never.
  - *`npm run demo:reset` / `dev:demo`* with `DEMO_DATABASE_URL` pointing at a throwaway Postgres's
    `expenses_demo` (and a decoy `DATABASE_URL` that was ignored): reset migrated and seeded an empty database,
    then put a modified one back to the demo state (42 transactions, 1 user); `dev:demo` skipped the seed ("Demo
    user already exists") and the dev server signed `demo` in (its session row landed in `expenses_demo`).
    `DEMO_DATABASE_URL` naming `expenses`, `other` or a `mysql://` URL is refused with exit code 1 before
    anything runs. In an agent worktree whose `node_modules` is a symlink, Turbopack cannot find `next`
    ("Could not find the Next.js package"), so the dev server was checked with `--webpack`; a normal clone is
    not affected.
  - *amd64*: `docker build --platform linux/amd64` built; under emulation `process.arch` is `x64`, health and the
    no-JS flow pass.
  Not checked: a Linux host (bind-mount ownership, root-owned backup files), Traefik, the hydrated client in a
  browser behind the proxies, Windows `cmd`, and a real GitHub release.
- **Operations tooling (2026-11-18) was verified on Docker Desktop (arm64) with throwaway Compose projects only.**
  Checked: the image without `sharp` built with `docker build .`, came up healthy through `deploy/compose.yaml` and
  migrated an empty database (the "Empty database" line logged); `docker compose run --rm backup` three times with
  `BACKUP_KEEP=2` (oldest pruned, files mode 600); `deploy/pg-major-upgrade.sh 18` from 17 with data (row counts
  matched, app healthy on 18, old volume intact, a second run refused), and a run with an injected failure after
  the restore (override moved aside, old database and app back with all rows). `make release` in a scratch clone
  with a local bare `origin`: the refusals (not main, ahead of origin, dirty tree, version not newer, existing tag,
  `--push` with `--dry-run`), a dry run, and a real release pushed to that bare repository. On 2026-12-24 the
  upgrade script ran with the source `docker-compose.yml` too, and twice in a row (17 to 18 to 19). Not checked: the
  scripts on a Linux host (root-owned backup files), `npm run build` in Windows `cmd`, and a release against the real
  GitHub repository. In one release test run two
  tests failed once and passed on the rerun; which ones was not captured.
- **No screen-reader pass.** Focus handling and labels were checked through the DOM. This includes the date and
  month pickers: roles, `aria-selected` / `aria-pressed`, the combobox trigger and roving focus were checked in
  headless Chrome through the DevTools protocol (keyboard and mouse events, light and dark, 1280px and 375px), not
  with VoiceOver or NVDA, and not on a real touch device or in Safari / Firefox (the e2e suite's picker tests run
  in Playwright's Firefox and WebKit since 2026-11-25; see the suite entry above).
- **Native dialogs were not exercised**: the confirmation dialog was stubbed, and test files were injected by
  script rather than chosen in a real file picker; downloads were fetched by script.
- **No real spreadsheet application** was used to open or re-save an exported CSV.
- **The /data "Copy" button never reached a real clipboard**: in the in-app browser pane the clipboard was refused
  and the selectable text box appeared; the "Copied" path was checked with a stubbed `navigator.clipboard`. Real
  drag-and-drop of a file onto the artifact's panel was simulated with a synthetic `drop` event in the harness.
- **Dropping files on /data's import area** was only simulated (a synthetic `drop` event with a `DataTransfer` in
  headless Chrome); no real drag from Finder or Explorer, and not in Safari / Firefox.
- *(superseded 2026-11-09 by Postgres)* **The 0001 migration on the owner's real database** was not run by the implementer (it is not theirs to touch);
  it is covered by synthetic populated databases in `tests/migrations.test.ts` and a browser upgrade check on a
  scratch database.
- **The Statement Importer has not run on claude.ai.** Everything was exercised against `dev/mock-claude.js`:
  the real `sample` (Haiku's actual answers, consent, rate limits, image limits), `db` (rules, snapshots, write
  errors), `user` and `downloads` were not. Real bank statements were never used (fixtures are synthetic), and
  the clipboard path was only seen failing over to the text box.
- **The Overview with a currency held only in archived wallets** (the switch's extra option) was checked by a
  rendering test, not in the browser: the demo data has no archived wallet. The Overview was checked on the demo
  database at 375px and 1280px in both schemes (no horizontal overflow); its chart was not checked with a month of
  many similar-sized days or with dozens of currencies in the switch.
- **/categories (step 7)** was checked on the demo database at 375px and 1280px in both schemes (no horizontal
  overflow, no console errors): rename and rename back, a duplicate name on rename and on add, adding "Probe" and
  removing it (confirm accepted), the replacement select of a used expense and a used income category, Escape and
  Cancel returning focus to the row, focus on the heading after a removal, an empty past month and an empty
  currency. Not checked in the browser: the refusal when an "unused" category gains transactions while its row is
  open, more than five spending categories (the ramp reuse is unit-tested), and the archived-only and no-wallet
  states (no such demo data). The month switcher's arrows (32px) and the currency pills (36px), shared with the
  Overview, are under the 44px touch target.
- **The wallet screens (step 5)** were checked on the demo database in headless Chrome at 375px (dark) and 1280px
  (light), with both schemes screenshotted at both widths for /wallets and the wallet page (no horizontal overflow):
  archive / unarchive (the ⋯ menu and the Archived list), creating a CHF wallet by typed code in the dialog (it
  closed and the card appeared) and deleting it from the ⋯ menu, renaming through the edit dialog (it closed over
  the wallet page), the Expense pill and N preselecting the wallet, and an in-place edit updating "Balance after".
  `confirm()` was auto-accepted by the harness; the datalist suggestions were not opened (a native control); the
  no-JS forms were covered by rendering tests and the action tests, not in a browser with scripts off.
- **No automated end-to-end tests.** Browser checks were done by hand during the build; the automated suite covers
  services, parsers and a few rendered components.
- **A real import of the owner's Spendee files** was run only against an in-memory database: the older single file
  (3,227 rows, balance matching an independent calculation) and the current per-wallet export (8 files, 382 rows,
  24 transfers paired, per-wallet net movement matching the planner's independent analysis, re-import adds
  nothing). Neither has been imported into a real instance through the UI.
- **Import / export gap closing (2026-11-18) is covered by tests only**: the CSV wallet rows and `group` /
  `archived` columns, the backup `archivedAt`, the context `group`, the broken-partner rule,
  the CSV resync, zip uploads (`fflate`), the proxy's 413 (unit-tested by calling `proxy()` with a `NextRequest`, not
  through a running server and a real browser — the claim that the Next.js client turns a `text/plain` 413 into an
  Error with the body as message comes from reading `server-action-reducer.js` of Next 16.4.5), and the
  preview-vs-confirmation sentence (render tests). Not checked: a real zip made by Spendee or macOS Finder, the
  panel in a browser, `next build` with the new `src/proxy.ts`, and that the /data link to
  `https://github.com/xalert/expenses-tracker/blob/main/docs/IMPORTING.md` resolves (it assumes that repository name).
- **Multi-file selection was exercised with files injected by script** (`DataTransfer`), not picked in a real
  file dialog; the 6 MB request limit with many small files (multipart overhead per file) was not measured.
- **Home-screen install (2026-11-25).** Checked on the standalone build (sharp removed, throwaway Postgres): the
  manifest (`application/manifest+json`), the three icons and `/apple-touch-icon.png` (`image/png`) answer 200
  without a session, and `/login`'s head links the manifest, the apple-touch icon, the favicon and the Apple meta
  tags; headless Chromium (DevTools `Page.getInstallabilityErrors`) reports no installability errors. Not checked:
  installing on a real iPhone (Safari "Add to Home Screen": icon, title, status bar, the top bar and Add button in
  standalone mode, sign-in surviving a relaunch) or a real Android phone (Chrome's install prompt, the maskable icon
  under the launcher's mask), and the icons by eye on a dark home screen.
- **Dependabot (2026-11-25) has run**: the groups come out as intended (`next` and `eslint-config-next` in one PR) and
  the Docker entry finds the Dockerfile's `FROM` and proposes the next major. Not checked: that the 7-day npm cooldown
  is applied.
- **Repeating entries (2026-11-25).** Covered: the date maths (`tests/recurrence.test.ts`), the services on PGlite
  (`tests/recurring.test.ts`: catch-up, the per-run bound, pause / resume, archive pausing, editing, deletion,
  categories, another user's rule), the hook through `getCurrentUser` (`tests/current-user.test.ts`), the actions,
  the backup round trip, render tests, and `e2e/recurring.spec.ts` (desktop and 375px). Two requests at once were
  checked once by hand against a real Postgres 17 (8 concurrent `materializeDueRecurring` runs on a pool: 401
  entries, none twice); there is no automated test of that on Postgres (PGlite has one connection, so its test only
  shows that repeated and overlapping calls create nothing twice). Not tried: time zones where today differs
  between server and account around midnight (the hook uses `todayInZone(user.timeZone)`, as every page does), a
  rule caught up across a daylight-saving change (dates are plain strings, so none is expected), and the hook's
  failure path (logged, request continues) other than by reading the code.
- **Reconcile balance (2026-11-25).** The wallet row lock (`FOR UPDATE OF wallets`) was checked once by hand on
  Postgres 17 (eight reconciliations of one wallet at once: one recorded the difference, seven found it matched; a
  ninth on another wallet at the same time shared the newly created category), not by a test: the service test runs
  on PGlite, which has one connection and so runs them one after the other. Checked in Chromium only (desktop and the 375px phone project, light and dark by screenshot);
  the live preview's announcement (`aria-live`) was not heard with a screen reader.
- **Budgets and category colours (2026-11-25)** were checked with unit / render / action tests, the backup round
  trip, two e2e tests (setting a budget and seeing it on /categories and the Overview, a refused amount kept; picking
  a colour with the keyboard and seeing the dot in the entry form) and by eye: screenshots of /categories (closed and
  with a row open) and the Overview on the demo data at 375px and 1280px in both schemes. Not checked: the meter
  with live provider rates (the screenshots ran with `EXCHANGE_RATES=false`, so RON and USD showed as "not counted"),
  a screen reader reading the meter inside a row button (its text is long: the counts, the amount and the budget
  lines are all part of the button's name), and two people setting the same category's first budget at the same
  moment (the unique-violation retry is not exercised by a test).
