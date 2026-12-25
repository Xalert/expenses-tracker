#!/usr/bin/env node
/**
 * Reset a user's password from the command line (there is no email-based reset):
 *
 *   docker compose exec expenses-tracker node scripts/reset-password.mjs <user ID or email>          # prints a generated password
 *   printf '%s' 'new password' | docker compose exec -T expenses-tracker node scripts/reset-password.mjs <user ID or email> --stdin
 *
 * Sets the new password and deletes every session of that user (all their devices are signed out). The identifier
 * is looked up like the sign-in field: an email when it contains `@`, otherwise a user ID, ignoring case.
 *
 * Plain ESM JavaScript on purpose: the Docker image has Node.js and the app's `pg`, but no tsx and no TypeScript.
 * The hash format is exactly src/lib/password.ts's (`scrypt$N$r$p$<salt b64>$<key b64>`); tests/reset-password.test.ts
 * checks that a hash written here verifies there.
 *
 * DATABASE_URL is required (the container has it). Outside production it refuses the development default database
 * (`expenses` on port 5433, the owner's real data) on any host and under any spelling of its URL, and a URL it cannot
 * read, like `npm run db:reset -- --yes` does (both use `mayBeDefaultDevDatabase` below).
 */
import { randomBytes, scrypt } from "node:crypto";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Keep in step with src/lib/password.ts and src/lib/constants.ts (tests compare them).
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 1024;
// Keep in step with DEFAULT_DEV_DATABASE_URL in src/db/index.ts (tests compare them).
export const DEFAULT_DEV_DATABASE_URL = "postgres://expenses:expenses@localhost:5433/expenses";

const USAGE = `Usage: node scripts/reset-password.mjs <user ID or email> [--stdin]

  (no option)  set a random password and print it
  --stdin      read the new password from standard input instead (${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters;
               one trailing newline is dropped)

Every session of the user is deleted. Needs DATABASE_URL.`;

/** scrypt hash in the format of src/lib/password.ts. */
export function hashPassword(password) {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$")),
    );
  });
}

/** A random password: 20 characters from an alphabet without look-alikes (about 115 bits). */
export function generatePassword(length = 20) {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      // Rejection sampling keeps every character equally likely.
      if (byte < 256 - (256 % alphabet.length) && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

/**
 * Set `password` for the account `identifier` names and delete all its sessions, in one transaction.
 * `client` is anything with `query(text, params) → { rows }` (a pg Client, or PGlite in tests).
 * Returns the user's id and user ID, or null when no account matches.
 */
export async function resetPassword(client, identifier, password) {
  const id = String(identifier ?? "").trim().toLowerCase();
  if (!id) return null;
  const column = id.includes("@") ? "email" : "username";
  const passwordHash = await hashPassword(password); // slow: before the transaction
  await client.query("begin");
  try {
    const { rows } = await client.query(
      `update users set password_hash = $1 where lower(${column}) = $2 returning id, username`,
      [passwordHash, id],
    );
    if (rows.length === 0) {
      await client.query("rollback");
      return null;
    }
    const { rows: deleted } = await client.query("delete from sessions where user_id = $1 returning id", [rows[0].id]);
    await client.query("commit");
    return { id: rows[0].id, username: rows[0].username, sessionsDeleted: deleted.length };
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  }
}

/**
 * The host, port and database `url` connects to, resolved the way `pg` (pg-connection-string + its defaults) does:
 * `?host=` and `?port=` override the URL's own; the database comes from the path (a `?dbname=` / `?database=`
 * parameter is ignored by pg), and an empty path falls back to PGDATABASE, then the user name; a missing host or
 * port to PGHOST / PGPORT, then localhost:5432. Returns null for anything that is not a readable postgres:// URL
 * (or that names a Unix socket), so callers can treat it as "unknown".
 * @param {string | undefined} url
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ host: string, port: number, database: string } | null}
 */
export function databaseTarget(url, env = process.env) {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") return null;
    const query = parsed.searchParams;
    const user = query.get("user") || decodeURIComponent(parsed.username) || env.PGUSER || env.USER || env.USERNAME || "";
    const host = (
      query.get("host") ||
      decodeURIComponent(parsed.hostname.replace(/^\[(.+)\]$/, "$1")) ||
      env.PGHOST ||
      "localhost"
    ).toLowerCase();
    if (host.startsWith("/")) return null;
    const port = Number(query.get("port") || parsed.port || env.PGPORT || 5432);
    if (!Number.isInteger(port)) return null;
    const path = parsed.pathname.replace(/^\//, "");
    const database = (path ? decodeURIComponent(path) : "") || env.PGDATABASE || user;
    if (!database) return null;
    return { host, port, database };
  } catch {
    return null; // not a URL, or a malformed %-escape
  }
}

/**
 * Whether `url` may be the development default database (`expenses` on port 5433, the owner's real data), however it
 * is spelled: `postgresql://`, other credentials, extra query parameters, a percent-encoded name, `?host=` / `?port=`
 * overrides, PG* variables. The host is not looked at: 127.1, `localhost.`, 2130706433, a name in /etc/hosts or this
 * machine's own name all reach the same server, and no list of loopback spellings is complete, so port 5433 with
 * database `expenses` on any host "may be" it (a remote one of that name and port is treated the same way). A URL
 * that cannot be read counts as "may be" too (callers ask or refuse). Used by this script and by `npm run db:reset`
 * (scripts/reset.ts).
 * @param {string | undefined} url
 * @param {Record<string, string | undefined>} [env]
 */
export function mayBeDefaultDevDatabase(url, env = process.env) {
  const target = databaseTarget(url, env);
  if (!target) return true;
  const dev = /** @type {{ host: string, port: number, database: string }} */ (databaseTarget(DEFAULT_DEV_DATABASE_URL, {}));
  return target.port === dev.port && target.database === dev.database;
}

/**
 * Why this DATABASE_URL must not be used, or null.
 * @param {string | undefined} url
 * @param {string | undefined} nodeEnv
 * @param {Record<string, string | undefined>} [env]
 */
export function databaseUrlProblem(url, nodeEnv, env = process.env) {
  if (!url) return "DATABASE_URL is not set. Pass it on the same command, e.g. DATABASE_URL=postgres://… node scripts/reset-password.mjs demo";
  if (nodeEnv !== "production" && mayBeDefaultDevDatabase(url, env)) {
    return "Refusing the default development database (database expenses on port 5433, on any host: real data), or a DATABASE_URL that cannot be read. Use expenses_demo or a scratch database.";
  }
  return null;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function main(argv) {
  const args = argv.filter((a) => !a.startsWith("--"));
  const flags = argv.filter((a) => a.startsWith("--"));
  if (flags.includes("--help") || args.length !== 1 || flags.some((f) => f !== "--stdin")) {
    console.error(USAGE);
    return 1;
  }
  const problem = databaseUrlProblem(process.env.DATABASE_URL, process.env.NODE_ENV);
  if (problem) {
    console.error(problem);
    return 1;
  }

  const fromStdin = flags.includes("--stdin");
  const password = fromStdin ? await readStdin() : generatePassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    console.error(`The password must have at least ${MIN_PASSWORD_LENGTH} characters.`);
    return 1;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    console.error(`The password can have at most ${MAX_PASSWORD_LENGTH} characters (the sign-in form takes no more).`);
    return 1;
  }

  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const user = await resetPassword(client, args[0], password);
    if (!user) {
      console.error(`No account with the ${args[0].includes("@") ? "email" : "user ID"} "${args[0]}".`);
      return 1;
    }
    const signedOut = `${user.sessionsDeleted} ${user.sessionsDeleted === 1 ? "session" : "sessions"} signed out`;
    if (fromStdin) console.log(`Password changed for ${user.username} (${signedOut}).`);
    else console.log(`New password for ${user.username}: ${password}\n(${signedOut}; ask them to change it on /account.)`);
    return 0;
  } finally {
    await client.end();
  }
}

// Started directly, also by a path through a symlinked folder (import.meta.url is the real path).
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
