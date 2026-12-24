# Self-hosting

The app runs from two containers started by one Compose file: a Next.js standalone server and a PostgreSQL 17
database with its data in a volume. No hosted platform or account is needed. The image is pure JavaScript and is
published for `linux/amd64` and `linux/arm64` (x86 servers, Raspberry Pi 4/5, Apple silicon).

The [README](../README.md#quick-start-docker) has the Compose quick start. This page has the [settings](#settings) and
everything else: running without Compose, HTTPS behind a reverse proxy, closing registration, where the
data lives, backup and restore, upgrading, and running without Docker.

- [Settings](#settings)
- [Prebuilt image](#prebuilt-image) (tags, [pinning every version](#pinning-every-version), publishing it from a fork)
- [Plain `docker run`](#plain-docker-run)
- [Health check and container user](#health-check-and-container-user) (and checking it from a monitor)
- [Behind a reverse proxy (HTTPS)](#behind-a-reverse-proxy-https) (nginx, Nginx Proxy Manager)
- [Closing registration](#closing-registration)
- [Accounts: forgotten passwords, sign-in limits](#accounts-forgotten-passwords-sign-in-limits)
- [Where the data lives](#where-the-data-lives)
- [Bind mount instead of a named volume](#bind-mount-instead-of-a-named-volume)
- [Backup](#backup) ([scheduled](#scheduled-backups)) · [Restore](#restore) ([moving to another machine](#moving-to-another-machine))
- [Upgrading](#upgrading) (rolling back, [PostgreSQL itself](#upgrading-postgresql-itself), [moving from SQLite](#moving-from-sqlite-older-versions))
- [Verifying the image](#verifying-the-image) (signature, SBOM, provenance)
- [Running without Docker (standalone build)](#running-without-docker-standalone-build)
- [Database notes](#database-notes)

## Settings

All runtime configuration is environment variables; nothing is baked into the image, and a restart applies a
change. With [`deploy/compose.yaml`](../deploy/compose.yaml), put them in a `.env` file next to it; with the source
[`docker-compose.yml`](../docker-compose.yml), edit its `environment:` block. Then run `docker compose up -d` again.

| variable | default (image) | default (dev) | meaning |
|---|---|---|---|
| `DATABASE_URL` | — (required; the Compose files set it) | `postgres://expenses:expenses@localhost:5433/expenses` | PostgreSQL connection URL (`postgres://user:password@host:5432/dbname`); the app migrates it on first use. Unset in production: the app refuses to start using the database |
| `COOKIE_SECURE` | `auto` | `auto` | session cookie `Secure` flag: `auto` = only when the request arrived as HTTPS (`X-Forwarded-Proto: https`); `true` = always; `false` = never |
| `TRUST_PROXY` | `false` | `false` | which `X-Forwarded-For` hop is the client, for the per-address [sign-in limit](#accounts-forgotten-passwords-sign-in-limits): `false` = trust no proxy (that limit is off; the per-account one always applies); `1` = one reverse proxy in front (the usual case), `N` = N proxies (the Nth hop from the right); `true` = the first hop, only when your proxy overwrites the header |
| `ALLOW_REGISTRATION` | `true` | `true` | `false` closes sign-ups (`/register` shows "Registration is disabled", the action refuses) |
| `EXCHANGE_RATES` | `true` | `true` | `false` stops the requests to `api.frankfurter.dev` for the converted "All in" views (Overview, Transactions day strip, Categories, Reports) and budget progress in another currency; fetched rates are kept in the database, and each user's own rates on `/rates` still apply |
| `PORT` | `3000` | `3000` | listen port inside the container |
| `HOSTNAME` | `0.0.0.0` | — | listen address (keep `0.0.0.0` in a container) |
| `MIGRATIONS_DIR` | `/app/drizzle` | `<cwd>/drizzle` | folder the SQL migrations are read from; leave as is |
| `ALLOWED_DEV_ORIGINS` | — | — | `npm run dev` only: extra hostnames allowed to open the dev server |

No time-zone setting is needed. "Today" (default dates, the current month) is each account's own: the date in the
time zone under **Account settings → Profile → Time zone**, which the browser fills in at registration or the first
sign-in. Only an account without one falls back to the server's date, which in the container is UTC.

Both Compose files also read these (they configure Compose, not the app; the `EXPENSES_TRACKER_*` ones only
`deploy/compose.yaml`):

| variable | default | meaning |
|---|---|---|
| `EXPENSES_TRACKER_VERSION` | `latest` | image tag; pin a release (`1.2.3`, or `1.2` for its fixes) or `sha-<commit>` |
| `EXPENSES_TRACKER_PORT` | `3000` | host port; `127.0.0.1:3000` publishes it to the machine itself only (a reverse proxy on the same host) |
| `EXPENSES_TRACKER_IMAGE` | `ghcr.io/xalert/expenses-tracker` | image repository, for a fork or a mirror |
| `POSTGRES_VERSION` | `17-alpine` | PostgreSQL image tag of `db` and the backup services; an exact release (`17.12-alpine`, or `17.12-alpine3.24` to fix the Alpine release too) [pins it](#pinning-every-version), a digest pins one image. Stay on major 17 and on `-alpine` |
| `POSTGRES_PASSWORD` | `expenses` | password of the `db` service's `expenses` user, also put into `DATABASE_URL`; use URL-safe characters. Set it in `.env` before the first start; the port is not published, which is why the default is tolerable |
| `BACKUP_KEEP` | `10` | how many `expenses-*.dump` files the [backup services](#backup) keep (the newest); `0` keeps all |
| `BACKUP_DIR` | `./backups` | folder on the host that the backup services write to; start it with `/` or `./` (Compose reads a bare name such as `backups` as a volume); an absolute path puts the dumps on another disk |
| `BACKUP_INTERVAL_HOURS` | `24` | hours (1–999) between the dumps of the [scheduled backup](#scheduled-backups) |
| `COMPOSE_PROFILES` | — | Compose's own variable; `backup-scheduled` turns the [scheduled backup](#scheduled-backups) on |

## Prebuilt image

The GitHub Actions workflow [`.github/workflows/docker-image.yml`](../.github/workflows/docker-image.yml) runs
typecheck, lint and the tests, then builds the image for `linux/amd64` and `linux/arm64` and pushes it to
`ghcr.io/xalert/expenses-tracker`:

| tag | follows |
|---|---|
| `latest`, `main` | the newest commit on `main` |
| `1.2.3`, `1.2`, `1` | the release tag `v1.2.3` (and the newest release in that minor / major line) |
| `sha-<commit>` | one exact commit on `main` |

[`deploy/compose.yaml`](../deploy/compose.yaml) runs it; everything in it can be set from a `.env` file next to
it, so the file itself never needs editing and can simply be downloaded again:

Its variables are in [Settings](#settings).

The file sets the Compose project name to `expenses-tracker`, so its volume is always
`expenses-tracker_pg-data`, whatever the folder is called. A clone's `docker-compose.yml` sets no name, so its
project (and volume prefix) is the clone's folder name: only a clone in a folder called `expenses-tracker` (the
`git clone` default) uses the same volume, so that switching between the prebuilt image and a source build keeps the
data. (Running a second instance on the same machine needs `-p <other-name>`.)

### Pinning every version

By default the stack follows two moving tags: `latest` is the newest commit on `main`, and `17-alpine` the newest
PostgreSQL 17.x. A `docker compose pull`, or the first start on another machine, brings in whatever is current. To
keep the versions fixed until you change them, name exact versions in `.env`:

```
EXPENSES_TRACKER_VERSION=1.2.3
POSTGRES_VERSION=17.12-alpine
```

and take `compose.yaml` from that release instead of from `main`:

```bash
curl -fsSLO https://raw.githubusercontent.com/xalert/expenses-tracker/v1.2.3/deploy/compose.yaml
```

An upgrade is then a [backup](#backup), the new number in `.env` (with the new release's `compose.yaml`) and
`docker compose up -d`. Compose pulls a tag the machine does not have yet by itself, so there is no `pull` step.
Between releases, `sha-<commit>` pins one commit of `main`.

`17.12-alpine` keeps PostgreSQL at 17.12, but the image behind the tag can still change: the official image is
rebuilt under the same tag when its Alpine base is updated, and `-alpine` follows each new Alpine release. A
`docker compose pull` or a new machine can then bring the same PostgreSQL on a different Alpine. `17.12-alpine3.24`
also fixes the Alpine release, and is still rebuilt for that release's fixes. For an image that never changes, add
its digest (what `docker buildx imagetools inspect postgres:17.12-alpine3.24` prints as `Digest:`):

```
POSTGRES_VERSION=17.12-alpine3.24@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73
```

Compose then runs exactly that image and nothing else; a newer build means a new digest in `.env`.

Keep `POSTGRES_VERSION` on the same major (a new one is a [dump and restore](#upgrading-postgresql-itself)) and on
the `-alpine` variant: the Debian-based images sort text by different rules, which can leave an existing database's
indexes on text columns wrong.

**Publishing from a fork.** Push the repository to GitHub; the workflow publishes `ghcr.io/<owner>/<repo>`
(lowercased) on every push to `main` and every `v*.*.*` tag. The first push creates the package as **private**:
open it under your profile's *Packages*, *Package settings* → *Change visibility* → *Public*, or every pull needs
a `docker login ghcr.io`. Then set `EXPENSES_TRACKER_IMAGE` (or edit the image line). A release is
`make release VERSION=1.2.3 PUSH=1` from a clean, up-to-date `main` (see
[`DEVELOPMENT.md`](DEVELOPMENT.md#releasing)); a plain `git tag v1.2.3 && git push origin v1.2.3` publishes too.
Pull requests run the tests and build the image but push nothing.

## Plain `docker run`

The app needs a PostgreSQL database; without Compose, start one and point `DATABASE_URL` at it:

```bash
docker network create expenses
docker run -d --name expenses-db --network expenses --restart unless-stopped \
  -e POSTGRES_USER=expenses -e POSTGRES_PASSWORD=change-me -e POSTGRES_DB=expenses \
  -v expenses-pg:/var/lib/postgresql/data postgres:17-alpine
docker run -d --name expenses-tracker --network expenses --restart unless-stopped \
  -p 3000:3000 \
  -e DATABASE_URL=postgres://expenses:change-me@expenses-db:5432/expenses \
  -e COOKIE_SECURE=auto -e ALLOW_REGISTRATION=true \
  ghcr.io/xalert/expenses-tracker:latest
```

To build it yourself, `docker build -t expenses-tracker .` and use `expenses-tracker` as the image.

The image has no native modules, so it is not tied to the architecture it was built on;
`docker buildx build --platform linux/amd64,linux/arm64 …` builds both if you publish to a registry.

With Compose, settings live in the `environment:` block of [`docker-compose.yml`](../docker-compose.yml); after
changing one, run `docker compose up -d` again. Runtime configuration is environment-only: nothing is baked in at
build time, and a restart applies a change.

## Health check and container user

`GET /api/health` returns `200 {"status":"ok"}` after a trivial DB query (`503` otherwise) and needs no auth.
The image's `HEALTHCHECK` uses it, so `docker ps` shows `healthy` / `unhealthy`.

A monitor (Gatus, Uptime Kuma, a cron `curl`) can ask the same address. It runs one `select 1` and writes nothing,
so a check every minute costs next to nothing. For Gatus:

```yaml
- name: Expenses Tracker
  url: "http://<host>:3000/api/health"
  interval: 1m
  conditions:
    - "[STATUS] == 200"
    - "[BODY].status == ok"
```

The app container runs as the unprivileged `node` user (uid/gid `1000`), not root.

## Behind a reverse proxy (HTTPS)

Put Caddy, Traefik, nginx or similar in front for HTTPS and point it at port 3000. The proxy must:

- pass the original `Host` header (or set `X-Forwarded-Host`). Server Actions (every form in the app) reject
  requests whose `Origin` does not match the host, so a proxy that rewrites `Host` to `localhost:3000` breaks
  sign-in and every form. The app detects this: the page says why the form was refused (on signing in under "Request
  refused"; a short page when JavaScript has not loaded yet), the request gets a `403`, and the app's log has a line starting
  `[origin-check] Refused a form post to …` naming the `Origin` and host it saw. Without the check Next.js
  would answer with a bare `500`;
- set `X-Forwarded-Proto` to `https`;
- accept uploads of 65 MB. Imports on `/data` take up to 5 MB of files, and a single backup (`.json`, plain or
  zipped) up to 64 MB: that is how an account moves to another instance, and a large account's backup is well over
  5 MB (about 10 MB for 50 000 entries). nginx's `client_max_body_size` defaults to **1 MB**; with a lower limit
  than 65 MB, imports past it fail with `413 Request Entity Too Large` before they reach the app, and the app can only
  say "The upload failed. Check your connection (and any proxy upload limit)…".

Then set `TRUST_PROXY=1` (one proxy in front; `2` for two, …) so the per-address sign-in limit can see client
addresses; see [Sign-in limits](#accounts-forgotten-passwords-sign-in-limits).

Caddy and Traefik do the first two by default (`reverse_proxy expenses-tracker:3000` is the whole Caddy config).
For nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host              $http_host;   # not $host: it drops a non-default port (:8443)
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    client_max_body_size 65m;         # imports on /data: 5 MB of files, or one backup up to 64 MB (nginx default: 1 MB)
}
```

`$http_host` is the `Host` exactly as the browser sent it, port included. `$host` works only when nginx listens
on the default port (443 / 80): on any other port the browser's `Origin` carries the port, `$host` does not, and
every form is refused with the "Request refused" 403 above. `X-Forwarded-For` with
`$proxy_add_x_forwarded_for` appends nginx's view of the client to whatever the client sent, which is what
`TRUST_PROXY=1` expects (it takes the right-most address, so a forged header does not get around the limit).

**Nginx Proxy Manager** needs nothing in a proxy host's Advanced tab. Scheme `http`, the app's address and port, and
a certificate on the SSL tab are enough: its own template passes the browser's host, sets `X-Forwarded-Proto`,
appends to `X-Forwarded-For` (so `TRUST_PROXY=1`) and accepts bodies up to 2000 MB. Websockets support is not
needed. (Read from the 2.17.0 templates and checked against an nginx carrying the same directives, also with
`proxy_request_buffering off`.)

How `COOKIE_SECURE` plays with this:

- `auto` (default, recommended): requests that came through the HTTPS proxy get a `Secure` session cookie; direct
  plain-HTTP requests on the LAN (`http://192.168.1.10:3000`) get a normal one with another name, so both keep working,
  also in one browser that opens both under the same host name. Each address has its own sign-in; under one host name,
  signing out over HTTPS ends both, signing out over plain HTTP only that one.
- `true`: the cookie is always `Secure`. Only use it when *every* request goes through HTTPS. Over plain HTTP the
  browser silently drops a `Secure` cookie, so signing in "succeeds" but you land straight back on the sign-in
  page with no error message.
- `false`: never `Secure` (only useful if your proxy terminates HTTPS but cannot send `X-Forwarded-Proto`).

If the app is reachable from the internet, publish it only through the proxy (e.g. `ports: ["127.0.0.1:3000:3000"]`
in the compose file) so nobody can reach it over plain HTTP, since `X-Forwarded-Proto` could otherwise be spoofed.

## Closing registration

Anyone who can reach `/register` can create an account. Once your household's accounts exist, set
`ALLOW_REGISTRATION: "false"` in `docker-compose.yml` (or `-e ALLOW_REGISTRATION=false`) and run
`docker compose up -d`. `/register` then shows "Registration is disabled", the register action refuses, the
sign-in page hides the sign-up link, and existing users are unaffected. Flip it back to `true` temporarily to add
someone.

## Accounts: forgotten passwords, sign-in limits

**Forgotten password.** There is no email-based reset; the sign-in page tells people to ask the administrator.
Reset it from the host, by user ID or email:

```bash
docker compose exec expenses-tracker node scripts/reset-password.mjs ana
```

It sets a random password, prints it (`New password for ana: …`) and signs that user out everywhere (all their
sessions are deleted). Give them the password; they can change it on **Account settings** (`/account`). To choose
the password yourself, pipe it in with `--stdin` (`-T` so Compose passes standard input through):

```bash
printf '%s' 'the new password' | docker compose exec -T expenses-tracker node scripts/reset-password.mjs ana --stdin
```

The script is plain JavaScript inside the image (`/app/scripts/reset-password.mjs`) and uses the container's
`DATABASE_URL`. From a standalone build without Docker, run `node scripts/reset-password.mjs <user>` in
`.next/standalone` with `DATABASE_URL` set.

**Sign-in limits.** After 5 failed sign-ins for one user ID or email within 15 minutes, or 30 from one client
address, further attempts for it are refused until the 15 minutes are up ("Too many sign-in attempts. Try again in
N minutes."). The same per-account limit guards the current-password checks on `/account`. The counters live in
the app's memory: a restart clears them (that is also how an administrator lifts a lockout), and if you run several
app containers each keeps its own (the Compose files run one).

The client address comes from the `X-Forwarded-For` header, which a client can fill with anything, so the app reads
it only as far as `TRUST_PROXY` says:

- unset or `false` (default): the header is ignored and the per-address limit is off; the per-account limit still
  applies. (The app cannot see the connection's own address, so without a trusted proxy it has nothing reliable.)
- `1`: one reverse proxy in front that appends the address it saw (nginx's `$proxy_add_x_forwarded_for`, Caddy,
  Traefik). The right-most hop is used, so a value the client wrote further left does not matter. `2`, `3`, …: that
  many proxies in a chain; the Nth hop from the right. A request with fewer hops gets no address.
- `true`: the first (left-most) hop; only right when your proxy **overwrites** the header
  (`proxy_set_header X-Forwarded-For $remote_addr;`).

With `TRUST_PROXY` set, publish the app only through the proxy (e.g. `ports: ["127.0.0.1:3000:3000"]`): a client
that reaches port 3000 directly can write the header itself.

**Signed-in devices.** `/account` lists each user's active sessions (browser and system from the user agent, when
signed in, when last active — updated at most every 5 minutes) with a Sign out per device and "Sign out other
devices". Sessions last 30 days.

**Account deletion.** Every user can delete their own account and all its data on `/account` (current password
plus their user ID typed out). It cannot be undone except from a database backup; the page suggests downloading
the JSON backup first.

## Where the data lives

Everything is in PostgreSQL, in the `db` service's volume `pg-data`, mounted at `/var/lib/postgresql/data`. With
`deploy/compose.yaml` the volume is always `expenses-tracker_pg-data`; with a clone's `docker-compose.yml` it is
`<folder>_pg-data`, after the clone's folder (see `docker volume ls`). On Linux it is
stored under `/var/lib/docker/volumes/<name>/_data`. The app container keeps nothing. `docker compose down` keeps
the volume; `docker compose down -v` **deletes it**, and with it every account.

The database port is not published, so only the Compose network reaches it. The default password (`expenses`) is
acceptable for that reason alone; put `POSTGRES_PASSWORD=<URL-safe password>` in `.env` before the first start
(it is part of `DATABASE_URL`; URL-encoding other characters does not help, because the database gets the text as
written and the app the decoded one). Changing it afterwards does not
change the password stored in an existing database (`docker compose exec db psql -U expenses -c "ALTER USER expenses
PASSWORD '…'"` does, then update `.env` and run `docker compose up -d`). To reach the database from the host (a GUI,
`psql`), publish it on loopback only by adding `ports: ["127.0.0.1:5432:5432"]` to the `db` service.

There is no reset command for a deployed instance (`npm run db:reset` is a development tool and refuses to run
with `NODE_ENV=production`). To start over, take a [backup](#backup), then `docker compose down -v` and
`docker compose up -d`: the app creates and migrates a new, empty database on first start.

## Bind mount instead of a named volume

The `postgres` image initialises its data directory itself, so a named volume (the default) needs no preparation.
If you prefer a host folder (`- ./pg-data:/var/lib/postgresql/data` on the `db` service), it must be empty or hold
a Postgres 17 data directory and be writable by the image's `postgres` user; a permission error in the `db`
container's log means it is not. Avoid network shares (NFS/SMB) for it. The app container has no data directory,
so the old requirement that a bind mount be writable by uid 1000 is gone.

## Backup

Both Compose files have two backup services that write the same files: `backup` takes one dump when you ask, and
[`backup-scheduled`](#scheduled-backups) takes one every day. Each has its own profile, so a plain
`docker compose up` starts neither until you turn the schedule on. For one dump now, from the folder with your
Compose file (the app can stay up):

```bash
docker compose run --rm backup
```

It writes `backups/expenses-<UTC date-time>.dump` next to the Compose file (`pg_dump` custom format: one compressed
file with the whole database, every account) and then deletes all but the newest `BACKUP_KEEP` (default 10) of
those files (newest by the time in the name; the file it has just written is always kept, even when the clock was
behind); set `BACKUP_KEEP=0` in `.env` to keep every one. A database with no accounts in it (a new one, or one
recreated after its volume was lost) is not dumped and nothing is deleted, so an empty database can never push the
real backups out.

That folder is on the same disk as the database. `BACKUP_DIR` in `.env` names another one, for example on a second
disk: `BACKUP_DIR=/mnt/other-disk/expenses-backups`. Start the value with `/` or `./`. Compose reads a bare name such
as `backups` as a Docker volume: with the schedule on, every `docker compose up` fails with `refers to undefined
volume`; with it off, the dumps go into a volume of that name instead of a folder. Create the folder yourself, with
the disk mounted. If the disk is not mounted when a backup container starts, Docker creates the missing folder on
the system disk and the dumps land there, next to the database, hidden under the mount point once the disk is
mounted again. From a clone (the source-build `docker-compose.yml`), keep it at `./backups` or point it outside the
clone: `.gitignore` and `.dockerignore` name only `backups`, so another folder inside the clone puts the dumps (every
account, password hashes included) into `git status` and into the image's build context. Without a second disk,
copy the files to another machine or storage yourself (rsync, a cloud sync folder, a USB disk).

On Linux the files belong to `root` (mode 600), because the container writes them as root; read them with `sudo`.
Without root on the host, the service can list them for you:

```bash
docker compose run --rm --entrypoint ls backup -l /backups
```

### Scheduled backups

Put this line in `.env` and run `docker compose up -d`:

```
COMPOSE_PROFILES=backup-scheduled
```

From then on the `backup-scheduled` service runs with the rest of the stack, on every `docker compose up -d`. It
takes a dump every 24 hours (`BACKUP_INTERVAL_HOURS` in `.env` sets another interval, 1 to 999), prunes to
`BACKUP_KEEP` each time, and comes back by itself after a reboot or a Docker restart. `docker compose run --rm
backup` still takes a single dump whenever you want one, before an upgrade for instance.

`docker compose logs backup-scheduled` shows each run and when the next one is due. What it does around the edges:

- **When it starts** it dumps only if the newest dump is older than the interval (or there is none); otherwise it
  waits for the rest of the interval. A reboot or a recreated container costs no extra dump.
- **A failed dump** (the database is down, the disk is full) is tried again after 10 minutes. After 6 failures in a
  row it waits the whole interval before the next round. After a reboot it first gives the database up to two
  minutes to come up.
- **A database with no accounts** is not dumped; it looks again every hour.
- **A stop during a dump** (a reboot, `docker compose down`) removes the unfinished file. One left behind by a
  power cut is removed by a later run, once it is an hour old.
- **A mistyped setting** does not stop the backups: an invalid `BACKUP_INTERVAL_HOURS` means 24, an invalid
  `BACKUP_KEEP` means nothing is deleted, and the log starts with a warning naming the value.

To turn it off, remove the line from `.env` and remove the container, which a plain `up` would leave running:

```bash
docker compose rm -sf backup-scheduled
```

The timer counts from the previous dump, so the dumps are not at a time of day you choose. If that matters, leave
the schedule off and put the one-shot command in the host's cron instead (`cd /path/to/folder && docker compose run
--rm backup`).

Without the service (or for a one-off file elsewhere), the same dump straight from the `db` container:

```bash
docker compose exec -T db pg_dump -U expenses -Fc expenses > expenses-$(date +%F).dump
```

Do not back up by copying the volume's files while Postgres runs. A dump restores into the same or a newer
PostgreSQL major version.

Each user can also download a **Full backup (JSON)** of their own account at `/data`; it imports into any instance,
but it covers one account (wallets, wallet groups, categories, transactions and transfers), not the whole
database, and not the account itself or its password.

## Restore

Stop the app and the scheduled backup, load the dump into the running `db` container, then start everything again:

```bash
docker compose stop expenses-tracker backup-scheduled
docker compose exec -T db pg_restore -U expenses -d expenses --clean --if-exists < backups/expenses-20260131-020000.dump
docker compose up -d
```

The [scheduled backup](#scheduled-backups) must not run during a restore: a dump of the half-restored database would
become the newest file and push an older good one out. The `stop` line works the same with the schedule off (there
is nothing to stop and it does not fail), and `up -d` starts the scheduled backup again only when `COMPOSE_PROFILES`
turns it on.

`--clean --if-exists` drops and recreates the objects in the dump, so the target can be the live database or an
empty one. Restore into the same Postgres major version (17), and use the image version that wrote
the dump or a newer one: a newer app applies its pending migrations on start; an older app cannot read a newer
schema.

Without root on the host the shell cannot read the dump (it is root's, mode 600). Let the backup service do the
restore instead; it has the file under `/backups` and already knows the database's address and password:

```bash
docker compose stop expenses-tracker backup-scheduled
docker compose run --rm --entrypoint pg_restore backup --clean --if-exists -d expenses /backups/expenses-20260131-020000.dump
docker compose up -d
```

### Moving to another machine

A dump carries everything: accounts, passwords and all their data. Take one on the old machine
(`docker compose run --rm backup`), copy the file into the new machine's backup folder, and there start only the
database, stop the app and the scheduled backup in case the stack already ran there, restore, then start the rest:

```bash
docker compose up -d db
docker compose stop expenses-tracker backup-scheduled
docker compose run --rm --entrypoint pg_restore backup --clean --if-exists -d expenses /backups/expenses-20260131-020000.dump
docker compose up -d
```

The data of a development setup moves the same way. From a clone, this writes the dump of the development database
(`npm run dev`'s, not the demo one):

```bash
docker compose -f compose.dev.yaml exec -T db pg_dump -U expenses -Fc expenses > moved-$(date +%F).dump
```

Copy it into the new machine's backup folder and restore it with the commands above, naming that file:

```bash
docker compose run --rm --entrypoint pg_restore backup --clean --if-exists -d expenses /backups/moved-2026-12-02.dump
```

Files named `expenses-*.dump` in the backup folder are pruned like any other backup; other names are left alone,
which is why a dump made by hand gets another name.

If the app on the new machine has already run, it has created its own empty tables. Restoring over them is fine
when both machines run the same version of the app. A dump from an older version has to go into a database the app
has not touched (as above: the database started alone on a new volume), because the tables that only the newer
version has would be left in place and its migrations would then fail on them.

## Upgrading

With the prebuilt image ([`deploy/compose.yaml`](../deploy/compose.yaml)):

```bash
docker compose run --rm backup  # first: a dump in backups/ (see Backup)
docker compose pull             # the newest image for your EXPENSES_TRACKER_VERSION
docker compose up -d            # recreates the app container; the database volume is kept
```

Built from source:

```bash
docker compose run --rm backup  # first: a dump in backups/
git pull
docker compose build --pull     # rebuild on the latest node:26-bookworm-slim
docker compose up -d            # recreates the container; the database volume is kept
```

What changed between releases is in [`CHANGELOG.md`](../CHANGELOG.md).

Pending database migrations are applied automatically when the new version starts (on first DB access, which the
health check triggers within seconds), all in one transaction: if one fails, nothing changes and the app logs the
error and does not become healthy. Before applying them the app logs which ones it is about to run; on a database
that already holds data that is a warning line, `[db] WARNING: applying N pending migration(s) to the existing
database: …`, in `docker compose logs expenses-tracker`. **The app makes no copy of the database before
migrating**; the backup above is your way back. To roll back, run the previous image (set `EXPENSES_TRACKER_VERSION`) and, if the
new version already migrated, [restore](#restore) the dump taken before the upgrade. Migrations only move forward.

### Amounts entered on an older Node

This is only for an app you run [without Docker](#running-without-docker-standalone-build) that has a wallet or a budget
in HUF, COP, IDR, PKR or RSD; every published Docker image has stored them the way the app reads them now. A Node whose
`node -p process.versions.icu` prints 77 or less (24.13 and older) counted these currencies in other units: 12,500 Ft was
stored as 1,250,000. The number of decimals is now part of the app, so such amounts show 100 times too large (RSD: a
hundredth).

If your amounts look like that after the upgrade, make a dump, stop the app and run this once. If they look right, do
not run it.

```sql
begin;
create temporary table rescale on commit drop as
  select * from (values ('HUF', 0.01), ('COP', 0.01), ('IDR', 0.01), ('PKR', 0.01), ('RSD', 100)) as r(currency, factor);
update transactions t set amount_minor = greatest(1, round(t.amount_minor * r.factor))
  from wallets w join rescale r using (currency) where w.id = t.wallet_id;
update recurring_transactions t set amount_minor = greatest(1, round(t.amount_minor * r.factor))
  from wallets w join rescale r using (currency) where w.id = t.wallet_id;
update budgets b set amount_minor = greatest(1, round(b.amount_minor * r.factor))
  from rescale r where r.currency = b.currency;
update wallets w set initial_balance_minor = round(w.initial_balance_minor * r.factor)
  from rescale r where r.currency = w.currency;
commit;
```

Amounts with fillér or paise are rounded to whole units, since these currencies have none in the app.

### Upgrading PostgreSQL itself

The Compose files follow `postgres:17-alpine`, so `docker compose pull` never changes the major version, and minor
releases (17.x) arrive with it with no extra steps (or when you raise `POSTGRES_VERSION`, if you
[pin it](#pinning-every-version)). A new major (18, …) cannot read the old data directory; it is a
dump and restore into a new volume, which [`deploy/pg-major-upgrade.sh`](../deploy/pg-major-upgrade.sh) does
safely. With the stack running, in the folder with your Compose file (download the script first if you have no
clone: `curl -fsSLO https://raw.githubusercontent.com/xalert/expenses-tracker/main/deploy/pg-major-upgrade.sh`):

```bash
bash pg-major-upgrade.sh 18
```

From a clone, `bash deploy/pg-major-upgrade.sh 18`. It shows the plan and asks you to type `upgrade`, then:

1. stops the app (and the scheduled backup, if it is running) and takes a fresh dump,
   `before-postgres-18-<time>.dump` in the [backup folder](#backup) (`./backups` next to the Compose file, or
   `BACKUP_DIR`), checks it with `pg_restore --list` and counts the rows of every table. The file is written through
   a one-off `backup` container, like the backups themselves, so it belongs to `root` like them and the script needs
   no `sudo`: an account in the `docker` group is enough;
2. writes a Compose override file (`compose.override.yaml` next to `compose.yaml`, `docker-compose.override.yml`
   next to `docker-compose.yml`; Compose merges it in by itself) that puts `db` and the backup services on
   `postgres:18-alpine` and `db` on a **new** volume, `<project>_pg-data-18`;
3. starts the new database, restores the dump into it, compares the row counts and the server version, and starts
   the app and the scheduled backup again.

From then on the override file sets the Postgres image and `POSTGRES_VERSION` no longer applies; to pin an exact
18.x release, edit the image lines in the override file.

The old volume is never changed or removed. If any step after stopping the app fails, the script moves the
override aside and starts the old database and the app again. Afterwards: to go back (losing what was written
since), run the "Back to …" line the script prints: `docker compose down`, delete the override file (after a second
upgrade: put back the one of the first, which the script keeps next to it as `….before-postgres-<version>`),
`docker compose up -d`; once you are satisfied, remove the old volume yourself with the `docker volume rm` line the
script prints. Keep running `docker compose` from that
folder without `-f`, or the override is not loaded and the old database comes back. It refuses to start when the
database is on a bind mount, the Compose file has no `backup` service (a copy older than the backup services: download
the current one first), or the override file already exists and was not written by it; then do it by hand: take
a [backup](#backup), stop everything, point `db` at an empty volume or folder with the new image, start `db`,
[restore](#restore), start the app.

### Moving from SQLite (older versions)

Versions of this app before the move to PostgreSQL (2026-11-09) stored data in a SQLite file in a `/data` volume.
**Those instances cannot be upgraded in place, and the owner decided not to write a migration.** Starting the new
image against an old volume does nothing with the old file; the `/data` volume is ignored and can be deleted once
you no longer need it. To bring data across, use each account's JSON backup:

1. On the **old** version, each user signs in, opens `/data` and downloads **Full backup (JSON)**.
2. Start the new version (empty PostgreSQL database) and register the account again (any user ID; it does not have
   to be the old one).
3. Signed in to the new instance, import the backup on `/data`: preview, then confirm. A backup may be up to 64 MB
   (other imports 5 MB); behind a reverse proxy, its upload limit must allow that
   ([Behind a reverse proxy](#behind-a-reverse-proxy-https)).

The import recreates wallets (name, currency, initial balance, archived flag, wallet group), categories,
transactions and transfers, all under the signed-in account. It does **not** carry over the account itself (user ID,
email, names), the password or sessions: the backup never contains them. Wallets and categories that the account already has are matched by name
(and currency or kind), not duplicated. Do this once per account.

## Verifying the image

Images published by the workflow are signed with [cosign](https://docs.sigstore.dev/) keyless signing: the
signature is tied to the GitHub Actions workflow that built the image, not to a key. To check one:

```bash
cosign verify ghcr.io/xalert/expenses-tracker:latest --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-identity-regexp '(?i)^https://github\.com/xalert/expenses-tracker/\.github/workflows/docker-image\.yml@'
```

Each image also carries an SBOM (SPDX) and SLSA provenance as BuildKit attestations:

```bash
docker buildx imagetools inspect ghcr.io/xalert/expenses-tracker:latest --format '{{ json .SBOM }}'
```

(`--format '{{ json .Provenance }}'` for the provenance.) `(?i)` is there because GitHub keeps the owner's
capitalisation in the identity while image names are lower case. A fork's images are signed by its own workflow;
replace `xalert/expenses-tracker` in both commands.

## Running without Docker (standalone build)

You need a PostgreSQL server (17 recommended) with an empty database and a user that owns it, and Node 22.12+.
`next build` produces a self-contained server in `.next/standalone` (`output: "standalone"`; the `drizzle/`
migrations are traced into it, and the app applies them on start):

```bash
npm run build
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public
cd .next/standalone && DATABASE_URL=postgres://expenses:secret@localhost:5432/expenses PORT=3000 node server.js
```

`DATABASE_URL` is required in production. The reverse-proxy, backup and upgrade notes above apply unchanged (run
`pg_dump` / `pg_restore` against your own server instead of through `docker compose exec`). `npm run build` works
in any shell, Windows `cmd` included. The standalone folder still contains `node_modules/sharp` (about 20 MB with
its libvips); the app never loads it, and the Docker image deletes it, so `rm -rf
.next/standalone/node_modules/sharp .next/standalone/node_modules/@img` is safe.

## Database notes

- PostgreSQL 17, through `pg` and Drizzle. `DATABASE_URL` is a `postgres://` or `postgresql://` URL and is required in
  production; in development it defaults to `postgres://expenses:expenses@localhost:5433/expenses`, the database
  that `npm run db:up` starts (see [`compose.dev.yaml`](../compose.dev.yaml)).
- Migrations live in `drizzle/` and are applied automatically the first time the app touches the database
  (once per process, in a transaction; foreign keys are always enforced).
- The database `expenses_demo` (created by the development container's init script) holds the demo data; `npm run
  dev:demo` and `npm run demo:reset` use it and never touch `expenses`. `npm run dev` is on `expenses`, the real
  data. To reset local data, use `npm run db:reset` (see [`DEVELOPMENT.md`](DEVELOPMENT.md#run-it)); it asks first and does not keep a copy, so
  take a backup with the app's JSON export or `pg_dump` before confirming.
- A scratch database: put `DATABASE_URL=postgres://expenses:expenses@localhost:5433/<scratch>` on the same command line
  (never `export` it).
