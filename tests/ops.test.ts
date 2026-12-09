/**
 * Operations files: the release script's pure parts (scripts/release.mjs), the two Compose files' backup service
 * staying in step, and the npm scripts that must run on any shell.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersions, newestTag, releaseChangelog, SEMVER } from "../scripts/release.mjs";
import { DEFAULT_DEMO_DATABASE_URL, demoDatabaseUrl } from "../scripts/with-demo-db.mjs";

const root = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("release script", () => {
  it("accepts only X.Y.Z versions", () => {
    for (const ok of ["0.1.0", "1.0.0", "10.20.30"]) expect(SEMVER.test(ok)).toBe(true);
    for (const bad of ["1.0", "v1.0.0", "01.0.0", "1.0.0-rc.1", "1.0.0 ", "x.y.z"]) expect(SEMVER.test(bad)).toBe(false);
  });

  it("compares versions numerically and finds the newest vX.Y.Z tag", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBe(-1);
    expect(newestTag(["v1.9.0", "v1.10.0", "v1.2.0", "nightly", "v2.0.0-rc.1"])).toBe("v1.10.0");
    expect(newestTag([])).toBeNull();
  });

  it("turns Unreleased into the version's section and starts a new empty one", () => {
    const before = "# Changelog\n\nIntro.\n\n## Unreleased\n\n- Added a thing\n\n## 1.0.0 (2026-01-01)\n\n- First\n";
    const { text, entry } = releaseChangelog(before, "1.1.0", "2026-02-01", ["- a commit"]);
    expect(entry).toBe("## 1.1.0 (2026-02-01)\n\n- Added a thing");
    expect(text).toBe(
      "# Changelog\n\nIntro.\n\n## Unreleased\n\n## 1.1.0 (2026-02-01)\n\n- Added a thing\n\n## 1.0.0 (2026-01-01)\n\n- First\n",
    );
  });

  it("uses the commit subjects when Unreleased is empty", () => {
    const { entry } = releaseChangelog("# Changelog\n\n## Unreleased\n", "0.2.0", "2026-03-01", ["- One", "- Two"]);
    expect(entry).toBe("## 0.2.0 (2026-03-01)\n\n- One\n- Two");
    expect(() => releaseChangelog("# Changelog\n", "0.2.0", "2026-03-01", [])).toThrow(/Unreleased/);
  });

  it("the committed CHANGELOG.md has an Unreleased section", () => {
    expect(read("CHANGELOG.md")).toMatch(/^## Unreleased$/m);
  });
});

describe("Compose files", () => {
  /** From the `backup` service to the top-level `volumes:`: both backup services and the comment between them. */
  const backupServices = (file: string) => {
    const text = read(file);
    const start = text.indexOf("\n  backup: &backup\n");
    const end = text.indexOf("\nvolumes:\n", start);
    expect(start).toBeGreaterThan(0);
    return text.slice(start, end);
  };

  it("deploy/compose.yaml and docker-compose.yml define the same two backup services", () => {
    const deployed = backupServices("deploy/compose.yaml");
    expect(backupServices("docker-compose.yml")).toBe(deployed);
    const [onDemand, scheduled, ...rest] = deployed.split("\n  backup-scheduled:\n");
    expect(rest).toHaveLength(0);

    expect(onDemand).toContain('profiles: ["backup"]');
    expect(onDemand).toContain("pg_dump -Fc");
    expect(onDemand).toContain("${BACKUP_DIR:-./backups}:/backups");
    expect(onDemand).toContain('restart: "no"');
    // `backup` gets no interval, so `docker compose run --rm backup` is always one dump, whatever `.env` says.
    expect(onDemand).not.toMatch(/^\s+BACKUP_INTERVAL_HOURS:/m);

    expect(scheduled).toContain("<<: *backup");
    expect(scheduled).toContain("<<: *backup-environment");
    expect(scheduled).toContain('profiles: ["backup-scheduled"]');
    expect(scheduled).toContain("restart: unless-stopped");
    // Always an interval (an empty variable falls back to 24): without one the script would dump once and exit, and
    // `unless-stopped` would start it again without end.
    expect(scheduled).toContain("BACKUP_INTERVAL_HOURS: ${BACKUP_INTERVAL_HOURS:-24}");
  });

  /** The shell script both backup services run, as written in the Compose file (`$` still doubled). */
  const backupScript = () => {
    const service = backupServices("deploy/compose.yaml").split("\n  backup-scheduled:\n")[0];
    const start = service.indexOf("    command:\n      - |\n");
    expect(start).toBeGreaterThan(0);
    return service.slice(start).split("\n").slice(2).join("\n");
  };

  it("the backup script doubles every $, so Compose leaves it to the shell, and parses as sh", () => {
    const script = backupScript();
    expect(script).not.toMatch(/(^|[^$])\$([^$]|$)/m);
    if (process.platform === "win32") return;
    const run = spawnSync("sh", ["-n"], { input: script.replaceAll("$$", "$"), encoding: "utf8" });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });

  it("the backup script never dumps or prunes a database without accounts", () => {
    const script = backupScript();
    expect(script).toContain("to_regclass('public.users')");
    expect(script).toContain("select count(*) from public.users");
    // The account check comes before the dump, and pruning only after a dump was written.
    const body = script.slice(script.indexOf("backup_once() {"));
    expect(body.indexOf("account_count) || return 1")).toBeLessThan(body.indexOf("pg_dump -Fc"));
    expect(body.indexOf("pg_dump -Fc")).toBeLessThan(body.indexOf('\n          prune "/backups/$$name" || true'));
  });

  it("a written dump is a success even when pruning cannot remove old ones", () => {
    const script = backupScript();
    const body = script.slice(script.indexOf("backup_once() {"));
    // backup_once ends with the prune: its status must not become the result.
    expect(body).toMatch(/\n {10}prune "\/backups\/\$\$name" \|\| true[^\n]*\n {10}return 0\n {8}\}/);
    const prune = script.slice(script.indexOf("prune() {"), script.indexOf("backup_once() {"));
    expect(prune).toContain('if err=$$(rm -f -- "$$old" 2>&1); then');
    expect(prune).toContain("Warning: could not remove old backup");
  });

  it("OPS-3: pruning keeps the dump this run wrote, even when the clock is behind", () => {
    if (process.platform === "win32") return;
    const dir = mkdtempSync(path.join(tmpdir(), "backup-prune-"));
    try {
      const backups = path.join(dir, "backups");
      const bin = path.join(dir, "bin");
      mkdirSync(backups);
      mkdirSync(bin);
      const stub = (name: string, body: string) => {
        writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
        chmodSync(path.join(bin, name), 0o755);
      };
      // A clock that is behind: the new dump's name sorts before every existing one.
      stub("date", '[ "$1" = "-u" ] && { echo 20250101-000000; exit 0; }\nexec /bin/date "$@"');
      stub("hostname", "echo testhost");
      stub("psql", 'case "$*" in *to_regclass*) echo t;; *count*) echo 2;; esac');
      stub("pg_dump", 'echo dump > "$3"');
      for (let day = 1; day <= 12; day++) {
        writeFileSync(path.join(backups, `expenses-202611${String(day).padStart(2, "0")}-000000.dump`), "old");
      }
      const script = backupScript().replaceAll("$$", "$").replaceAll("/backups", backups);
      const run = spawnSync("sh", ["-ec", script], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BACKUP_KEEP: "10", BACKUP_INTERVAL_HOURS: "" },
      });
      expect(run.stderr).toBe("");
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("Backup written: backups/expenses-20250101-000000.dump");
      const left = readdirSync(backups).sort();
      expect(left).toHaveLength(10);
      expect(left).toContain("expenses-20250101-000000.dump");
      expect(left).not.toContain("expenses-20261101-000000.dump");
      expect(left).toContain("expenses-20261112-000000.dump");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed rename removes the unfinished file and forgets it", () => {
    const script = backupScript();
    expect(script).toMatch(
      /if ! mv "\$\$partial" "\/backups\/\$\$name"; then\n {12}rm -f -- "\$\$partial"\n {12}partial=\n {12}return 1\n/,
    );
    expect(script).not.toContain("|| return 1\n          partial=");
  });

  it("the unfinished file is named per container and never matches the prune glob", () => {
    const script = backupScript();
    // `backup` and `backup-scheduled` share the folder: the hostname keeps two runs in one second apart.
    expect(script).toContain('partial="/backups/$$name.$$(hostname).partial"');
    expect(script).toContain('name="expenses-$$(date -u +%Y%m%d-%H%M%S).dump"');
    // The prune glob ends in .dump; the stale cleanup matches the new and the old (.dump.partial) names.
    expect(script).toContain("ls -1 /backups/expenses-*.dump |");
    expect(script).toContain("-name 'expenses-*.partial' -mmin +60");
  });

  it("a stop during a dump ends pg_dump and removes its unfinished file", () => {
    const script = backupScript();
    expect(script).toContain("trap on_stop TERM INT");
    // In the background, so that the trap runs at once instead of after pg_dump returns.
    expect(script).toContain('pg_dump -Fc -f "$$partial" &');
    expect(script).toContain('wait "$$dump_pid"');
    expect(script).toMatch(/on_stop\(\) \{[\s\S]*kill "\$\$dump_pid"[\s\S]*rm -f -- "\$\$partial"[\s\S]*\n {8}\}/);
    expect(script).toContain("-name 'expenses-*.partial'");
  });

  it("the scheduled loop retries a failed dump soon, skips a dump on restart, and never exits on bad settings", () => {
    const script = backupScript();
    expect(script).toMatch(/^ *retry_seconds=600 /m);
    expect(script).toMatch(/^ *retry_limit=6 /m);
    expect(script).toMatch(/^ *recheck_seconds=3600 /m);
    expect(script).toContain('stat -c %Y "$$newest"');
    // After the one-shot branch nothing may exit with an error: `restart: unless-stopped` would restart it forever.
    const scheduled = script.slice(script.indexOf("\n        # Scheduled."));
    expect(scheduled.length).toBeGreaterThan(100);
    expect(scheduled).not.toMatch(/exit [1-9]/);
    expect(scheduled).toContain("hours=24");
    expect(scheduled).toContain("keep=0");
  });

  it("both files say BACKUP_DIR must be a path, not a bare name", () => {
    for (const file of ["deploy/compose.yaml", "docker-compose.yml"]) {
      expect(read(file)).toMatch(/BACKUP_DIR[^\n]*\n?[^\n]*must start with \/ or \.\//);
    }
  });

  it("both Compose files pass TRUST_PROXY to the app, off by default", () => {
    expect(read("deploy/compose.yaml")).toContain("TRUST_PROXY: ${TRUST_PROXY:-false}");
    expect(read("docker-compose.yml")).toContain('TRUST_PROXY: "false"');
  });

  it("the backup services use the same Postgres image as db, and POSTGRES_VERSION can pin it", () => {
    for (const file of ["deploy/compose.yaml", "docker-compose.yml"]) {
      // Two image lines: `db` and `backup`; `backup-scheduled` takes its image from `backup` through the anchor.
      const images = [...read(file).matchAll(/image: (postgres:\S+)/g)].map((m) => m[1]);
      expect(images).toEqual(["postgres:${POSTGRES_VERSION:-17-alpine}", "postgres:${POSTGRES_VERSION:-17-alpine}"]);
    }
  });

  it("the Postgres upgrade script moves the scheduled backup to the new image too", () => {
    const script = read("deploy/pg-major-upgrade.sh");
    expect(script).toContain("grep -qE '^  backup-scheduled:' \"$compose_file\"");
    expect(script).toMatch(/scheduled_block="  backup-scheduled:\n    image: postgres:\$target-alpine"/);
  });

  it("OPS-2: the Postgres upgrade script writes and reads its dump through a backup container, not as the caller", () => {
    const script = read("deploy/pg-major-upgrade.sh");
    expect(script).toContain('backup_run() { dc run --rm --no-deps -T backup "$1"; }');
    // Nothing in the backup folder is touched by the calling user (root owns it on Linux).
    expect(script).not.toMatch(/mkdir -p backups|> "\$dump|< "\$dump|mv "\$dump/);
    expect(script).toMatch(/dc exec -T db pg_dump -U expenses -Fc expenses \|\n\s+backup_run "umask 077; cat > /);
    expect(script).toMatch(/backup_run "cat '\/backups\/\$dump_name'" < \/dev\/null \|\n\s+dc exec -T db pg_restore /);
    // Refused before anything is stopped when there is no backup service to run.
    expect(script.indexOf("has no backup service")).toBeLessThan(script.indexOf("armed=1\n"));
    for (const file of ["deploy/compose.yaml", "docker-compose.yml"]) expect(read(file)).toMatch(/^ {2}backup:/m);
  });

  it("the Postgres upgrade script recovers through an EXIT trap, armed before anything is stopped", () => {
    const script = read("deploy/pg-major-upgrade.sh");
    // Not an ERR trap: under `set -e` a failure inside a function (dc, psql_db) exits without running it.
    expect(script).toContain("trap restart_old EXIT\narmed=1\n");
    expect(script).not.toMatch(/trap [^\n]* ERR/);
    expect(script.indexOf("armed=1\n")).toBeLessThan(script.indexOf("dc stop expenses-tracker"));
    // Disarmed only after the final start succeeded.
    expect(script).toMatch(/\nup_all\narmed=0\n/);
  });
});

describe("npm scripts", () => {
  const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };

  it("build and start set NODE_ENV without shell syntax (Windows cmd)", () => {
    expect(scripts.build).toBe("node scripts/next-production.mjs build");
    expect(scripts.start).toBe("node scripts/next-production.mjs start");
  });

  it("no script sets an environment variable inline (VAR=value is not valid in Windows cmd)", () => {
    for (const [name, script] of Object.entries(scripts)) expect(script, name).not.toMatch(/(^|\s|&&)[A-Z_]+=/);
  });

  it("dev:demo and demo:reset run every step through the demo-database wrapper", () => {
    for (const name of ["dev:demo", "demo:reset"]) {
      const steps = scripts[name].split("&&").map((s) => s.trim());
      for (const step of steps) expect(step, name).toMatch(/^node scripts\/with-demo-db\.mjs /);
    }
    expect(scripts["demo:reset"]).toContain("scripts/reset.ts --demo --yes");
  });
});

describe("scripts/with-demo-db.mjs", () => {
  it("uses expenses_demo and ignores an inherited DATABASE_URL", () => {
    expect(demoDatabaseUrl({})).toBe(DEFAULT_DEMO_DATABASE_URL);
    expect(new URL(DEFAULT_DEMO_DATABASE_URL).pathname).toBe("/expenses_demo");
    expect(demoDatabaseUrl({ DATABASE_URL: "postgres://expenses:expenses@localhost:5433/expenses" })).toBe(
      DEFAULT_DEMO_DATABASE_URL,
    );
    expect(demoDatabaseUrl({ DEMO_DATABASE_URL: "postgresql://u:p@db.lan:5432/expenses_demo" })).toBe(
      "postgresql://u:p@db.lan:5432/expenses_demo",
    );
  });

  it("refuses any other database in DEMO_DATABASE_URL", () => {
    for (const url of [
      "postgres://expenses:expenses@localhost:5433/expenses",
      "postgres://expenses:expenses@localhost:5433/",
      "postgres://expenses:expenses@localhost:5433",
      "postgres://expenses:expenses@localhost:5433/expenses_demo2",
      "postgres://expenses:expenses@localhost:5433/expenses_demo/x",
      "mysql://u:p@localhost/expenses_demo",
      "not a url",
    ]) {
      expect(() => demoDatabaseUrl({ DEMO_DATABASE_URL: url }), url).toThrow();
    }
  });

  it("refuses in a real run, before starting the command", () => {
    const run = spawnSync(process.execPath, [path.join(root, "scripts/with-demo-db.mjs"), "node", "-e", "console.log('ran')"], {
      env: { ...process.env, DEMO_DATABASE_URL: "postgres://expenses:expenses@localhost:5433/expenses" },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain("ran");
    expect(run.stderr).toContain("Refusing");

    const ok = spawnSync(
      process.execPath,
      [path.join(root, "scripts/with-demo-db.mjs"), process.execPath, "-e", "console.log(process.env.DATABASE_URL)"],
      { env: { ...process.env, DATABASE_URL: "postgres://x@localhost/expenses", DEMO_DATABASE_URL: "" }, encoding: "utf8" },
    );
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim()).toBe(DEFAULT_DEMO_DATABASE_URL);
  });
});
