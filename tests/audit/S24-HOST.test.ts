/**
 * Findings HOST-* of the sweep of 2026-12-24: installing, running, upgrading and developing the app. No Docker and no
 * network: the upgrade script runs against a stand-in `docker` in a temporary folder, and `make` only prints (`-n`).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hasCurrentAgentRules, hasCurrentAgentUpgrade } from "next/dist/server/lib/generate-agent-files";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "@/db";
import { wallets } from "@/db/schema";
import { seedDemoData } from "@/server/maintenance";
import { useFreshDb } from "../helpers";

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "s24-host-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Answers like `docker` for a stack whose db follows Compose's rule: postgres:17 on pg-data, unless the override file
 * in the current folder says otherwise. Every up / stop / down is logged with the version and volume it acted on.
 */
const STUB_DOCKER = String.raw`#!/usr/bin/env bash
major=17; volume=pg-data
if [ -f compose.override.yaml ]; then
  major=$(sed -n 's/^    image: postgres:\([0-9]*\)-alpine$/\1/p' compose.override.yaml | head -1)
  volume=$(sed -n 's#^      - \(pg-data[^:]*\):/var/lib/postgresql/data$#\1#p' compose.override.yaml | head -1)
fi
case "$*" in
  "compose ps -q db") echo cid ;;
  "inspect -f {{.State.Running}} cid") echo true ;;
  "inspect -f {{index .Config.Labels "*) echo proj ;;
  "inspect -f "*"{{.Type}}"*) echo volume ;;
  "inspect -f "*"{{.Name}}"*) echo "proj_$volume" ;;
  "volume inspect "*) exit 1 ;;
  "image inspect "* | "ps -q "*) ;;
  "compose exec -T db psql "*"show server_version_num") echo "$major""0004" ;;
  "compose exec -T db psql "*) echo "users=1" ;;
  "compose exec -T db pg_dump "*) echo dump ;;
  "compose exec -T db pg_restore "* | "compose run "*) cat > /dev/null ;;
  "compose up "* | "compose stop "* | "compose down"*) echo "$* -> postgres $major on $volume" >> started.log ;;
  *) echo "stand-in docker: unexpected call: $*" >&2; exit 99 ;;
esac
`;

describe("running and upgrading", () => {
  it("HOST-1: after a second major upgrade, the printed way back returns to the version and volume it names", () => {
    mkdirSync(path.join(dir, "bin"));
    writeFileSync(path.join(dir, "bin", "docker"), STUB_DOCKER);
    chmodSync(path.join(dir, "bin", "docker"), 0o755);
    copyFileSync(path.join(root, "deploy/compose.yaml"), path.join(dir, "compose.yaml"));
    const env = { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, COMPOSE_FILE: "", POSTGRES_VERSION: "" };
    const bash = (...args: string[]) => spawnSync("bash", args, { cwd: dir, env, encoding: "utf8" });
    const lastStart = () => readFileSync(path.join(dir, "started.log"), "utf8").trim().split("\n").at(-1);

    const first = bash(path.join(root, "deploy/pg-major-upgrade.sh"), "--yes", "18");
    expect(first.status, first.stderr).toBe(0);
    expect(lastStart()).toBe("compose up -d -> postgres 18 on pg-data-18");
    const second = bash(path.join(root, "deploy/pg-major-upgrade.sh"), "--yes", "19");
    expect(second.status, second.stderr).toBe(0);
    expect(lastStart()).toBe("compose up -d -> postgres 19 on pg-data-19");

    // The override's own comment names the file to put back.
    const named = /replace this file with (\S+), docker/.exec(readFileSync(path.join(dir, "compose.override.yaml"), "utf8"))?.[1];
    expect(named && existsSync(path.join(dir, named)), `${named} exists`).toBe(true);

    // "Back to 18 (loses what was written since): <commands>", run as printed; then the first upgrade's own line.
    const back = (out: string) => /^Back to \d+ \([^)]*\): (.+)$/m.exec(out)![1];
    expect(bash("-c", back(second.stdout)).status).toBe(0);
    expect(lastStart()).toBe("compose up -d -> postgres 18 on pg-data-18");
    expect(bash("-c", back(first.stdout)).status).toBe(0);
    expect(lastStart()).toBe("compose up -d -> postgres 17 on pg-data");
  });

  it("HOST-2: the guides do not offer URL-encoding POSTGRES_PASSWORD, which the database and the app read differently", () => {
    const template = /DATABASE_URL: (postgres:\S+)/.exec(read("deploy/compose.yaml"))![1];
    // `db` and the backup get the variable as written; the app gets it inside DATABASE_URL, which pg decodes.
    const appPassword = (value: string) =>
      new Client({ connectionString: template.replace("${POSTGRES_PASSWORD:-expenses}", () => value) }).password;
    expect(appPassword("pass-word_1.2~3")).toBe("pass-word_1.2~3");
    expect(appPassword("p%40ss%2Fword")).toBe("p@ss/word");
    for (const file of ["docs/SELF-HOSTING.md", "docs/SPEC.md"]) expect(read(file), file).not.toMatch(/or URL-encode/);
  });

  it("HOST-3: a script started by a path through a symlinked folder runs", () => {
    symlinkSync(root, path.join(dir, "current"), "dir");
    // No arguments: each prints its usage or says what is missing, and touches nothing.
    for (const script of ["reset-password.mjs", "with-demo-db.mjs", "release.mjs"]) {
      const run = (folder: string) =>
        spawnSync(process.execPath, [path.join(folder, "scripts", script)], { encoding: "utf8", env: { ...process.env, DATABASE_URL: "" } });
      const direct = run(root);
      expect(direct.stdout + direct.stderr, script).not.toBe("");
      const linked = run(path.join(dir, "current"));
      expect([linked.status, linked.stdout, linked.stderr], script).toEqual([direct.status, direct.stdout, direct.stderr]);
    }
  });

  it("HOST-9: a database that cannot be reached is not reported as a failed migration", async () => {
    const err = await createDatabase("postgres://expenses:expenses@127.0.0.1:1/none").catch((e: unknown) => e as Error);
    expect((err as Error).message).toMatch(/^Could not connect to the database: .*ECONNREFUSED/);
  });
});

describe("developing and releasing", () => {
  it("HOST-4: every document that names a minimum Node version names one that can build the app", () => {
    // `next build` require()s an ES module (@tailwindcss/node loads magic-string), which Node does since 22.12.
    const named = Object.fromEntries(
      ["README.md", "docs/DEVELOPMENT.md", "docs/SELF-HOSTING.md"].map((file) => [file, /Node (\d+\.\d+)\+/.exec(read(file))?.[1]]),
    );
    expect(named).toEqual({ "README.md": "22.12", "docs/DEVELOPMENT.md": "22.12", "docs/SELF-HOSTING.md": "22.12" });
    expect((JSON.parse(read("package.json")) as { engines: { node: string } }).engines.node).toBe(">=22.12");
  });

  it("HOST-5: the seed's message and the guide give the number of wallets the demo data has", async () => {
    const db = await useFreshDb();
    await seedDemoData();
    expect(await db.$count(wallets)).toBe(6);
    expect(read("scripts/seed.ts")).toContain("Seeded demo user with 6 wallets");
    expect(read("docs/DEVELOPMENT.md")).toContain("a demo user, six wallets");
  });

  it("HOST-7: `next dev` finds the tracked AGENTS.md as it would write it, so starting it leaves the tree clean", () => {
    expect(hasCurrentAgentRules(root), "documentation block").toBe(true);
    // Off, so that Next neither writes its upgrade block nor finds one to remove.
    expect(read("next.config.ts")).toMatch(/^ {4}agentUpgrade: false,$/m);
    expect(hasCurrentAgentUpgrade(root), "upgrade block").toBe(false);
  });

  it("HOST-10: only a push to main moves the image's `latest` tag", () => {
    const workflow = read(".github/workflows/docker-image.yml");
    expect(workflow).toContain("type=raw,value=latest,enable={{is_default_branch}}");
    expect(workflow, "docker/metadata-action adds `latest` to a version tag by default").toMatch(/^ {10}flavor: latest=false$/m);
  });

  it("HOST-11: a changelog entry's headings survive in the release tag", () => {
    const repo = path.join(dir, "tagged");
    mkdirSync(repo);
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "tag.gpgSign=false", "-c", "commit.gpgSign=false", ...args], { cwd: repo, encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "x");
    // The options release.mjs passes, with an entry that has a heading.
    const options = /git\("tag", "-a", tag, (.*?)"-m",/.exec(read("scripts/release.mjs"))![1].match(/[^",\s]+/g) ?? [];
    git("tag", "-a", "v1.0.0", ...options, "-m", "v1.0.0\n\n### Fixes\n- one");
    expect(git("tag", "-l", "--format=%(contents)", "v1.0.0")).toContain("### Fixes");
  });

  it("HOST-8: `make release` pushes only with PUSH=1", () => {
    // -n prints the commands instead of running them.
    const printed = (...args: string[]) =>
      execFileSync("make", ["-n", "release", "VERSION=1.2.3", ...args], { cwd: root, encoding: "utf8" });
    expect(printed()).not.toContain("--push");
    expect(printed("PUSH=1")).toContain("--push");
    expect(printed("PUSH=0")).not.toContain("--push");
  });
});
