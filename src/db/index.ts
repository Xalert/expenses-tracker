import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { demoLoginLine, DEMO_USER } from "@/lib/demo";
import * as schema from "./schema";

/** Any Drizzle Postgres database over `schema`: node-postgres at runtime, PGlite in tests. */
export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A DB handle or the `tx` handed to a `db.transaction(async (tx) => ...)` callback. */
export type DBOrTx = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];

/** What `npm run dev` connects to when DATABASE_URL is unset outside production (the owner's real dev data). */
export const DEFAULT_DEV_DATABASE_URL = "postgres://expenses:expenses@localhost:5433/expenses";

/** Migrations folder: `MIGRATIONS_DIR` or `<cwd>/drizzle` (also correct for the standalone server). */
export function resolveMigrationsDir(): string {
  const dir = process.env.MIGRATIONS_DIR;
  if (dir) return path.isAbsolute(dir) ? dir : path.join(/*turbopackIgnore: true*/ process.cwd(), dir);
  return path.join(process.cwd(), "drizzle");
}

/** The configured database URL; throws in production when unset, falls back to the dev default otherwise. */
export function resolveDatabaseUrl(url = process.env.DATABASE_URL): string {
  if (url) return url;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "DATABASE_URL is not set. Set it to a PostgreSQL connection URL, e.g. postgres://user:password@host:5432/dbname.",
    );
  }
  return DEFAULT_DEV_DATABASE_URL;
}

/** The URL with the password masked, for "Database: ..." lines. */
export function describeDatabase(url = process.env.DATABASE_URL || DEFAULT_DEV_DATABASE_URL): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

/** Which migrations in `migrationsFolder` the database has not applied yet, and whether it already holds any. */
export type MigrationStatus = { existing: boolean; pending: string[] };

/**
 * Compare the migrations folder's journal with drizzle's own table, the way drizzle's migrator does: a migration
 * is pending when its journal timestamp is newer than the last one recorded. Read-only (no table is created).
 */
export async function migrationStatus(db: DBOrTx, migrationsFolder = resolveMigrationsDir()): Promise<MigrationStatus> {
  const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const result = (await db.execute(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  )) as unknown as { rows: { present: boolean }[] };
  let last: number | null = null;
  if (result.rows[0]?.present) {
    const max = (await db.execute(
      sql`select max(created_at) as last from drizzle.__drizzle_migrations`,
    )) as unknown as { rows: { last: string | number | null }[] };
    last = max.rows[0]?.last == null ? null : Number(max.rows[0].last);
  }
  return {
    existing: last !== null,
    pending: journal.entries.filter((e) => last === null || e.when > last).map((e) => e.tag),
  };
}

/** The line logged before migrating, or null when nothing is pending. An existing database gets a warning. */
export function migrationNotice(status: MigrationStatus): { warn: boolean; text: string } | null {
  if (status.pending.length === 0) return null;
  const list = status.pending.join(", ");
  if (!status.existing) {
    return { warn: false, text: `[db] Empty database: applying ${status.pending.length} migration(s): ${list}` };
  }
  const text =
    `[db] WARNING: applying ${status.pending.length} pending migration(s) to the existing database: ${list}. ` +
    "They run in one transaction and only move forward; the way back is a backup taken before this start " +
    "(docs/SELF-HOSTING.md#backup).";
  return { warn: true, text };
}

/**
 * SQLSTATEs of a transaction that lost to an overlapping one, with nothing written: a deadlock Postgres ended by
 * cancelling it, and a foreign key whose row changed after the service had checked it (its wallet was deleted, or the
 * row being deleted has just been used: 23001 from PostgreSQL 18 on, 23503 before).
 */
const LOST_TO_ANOTHER = ["40P01", "23503", "23001"];

/** True when `err`, raw or wrapped by Drizzle (`cause`), has one of `LOST_TO_ANOTHER`. */
function lostToAnother(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    if (LOST_TO_ANOTHER.includes(String((e as { code?: unknown }).code))) return true;
  }
  return false;
}

/**
 * Make `db.transaction` run its callback again when it lost to an overlapping request (`LOST_TO_ANOTHER`). Two requests
 * of one account at the same moment can lock the same rows in opposite orders (a repeating entry that falls due locks
 * its rule, then its category; removing that category locks the category, then its rules), or one can delete a row the
 * other has just checked. The second run sees what the other request did, so it either works or the service's own check
 * answers ("Wallet not found."); without it the request would end as a server error. The callbacks only touch the
 * database, so running one again has no other effect. Five attempts, because a removal can lose to several due entries
 * one after the other; Postgres takes a second to notice each deadlock.
 */
export function retryOverlaps<T extends Pick<DB, "transaction">>(db: T, attempts = 5): T {
  const transaction = db.transaction.bind(db);
  db.transaction = (async (run, config) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await transaction(run, config);
      } catch (err) {
        if (attempt >= attempts || !lostToAnother(err)) throw err;
      }
    }
  }) as DB["transaction"];
  return db;
}

/** Open a pooled connection and apply pending migrations (one transaction; rolled back as a whole on error). */
export async function createDatabase(url?: string): Promise<DB> {
  // A database host that drops packets fails a connection after 10 s instead of the OS TCP timeout (minutes); the
  // same limit applies to a request waiting for a free client of the 10.
  const pool = new Pool({ connectionString: resolveDatabaseUrl(url), max: 10, connectionTimeoutMillis: 10_000 });
  // An idle client dropping (server restart) must not crash the process; the pool replaces it.
  pool.on("error", (err) => console.error("[db] idle client error:", err.message));
  const db = drizzlePg({ client: pool, schema });
  try {
    (await pool.connect()).release();
  } catch (err) {
    await pool.end().catch(() => {});
    // A host with several addresses (localhost) fails with one error per address and no message of its own.
    const { message, errors } = err as AggregateError;
    const reason = message || errors?.map((e) => (e as Error).message).join("; ") || String(err);
    throw new Error(`Could not connect to the database: ${reason}`, { cause: err });
  }
  try {
    const migrationsFolder = resolveMigrationsDir();
    const notice = migrationNotice(await migrationStatus(db, migrationsFolder));
    if (notice) (notice.warn ? console.warn : console.log)(notice.text);
    await migrate(db, { migrationsFolder });
  } catch (err) {
    await pool.end().catch(() => {});
    const e = err as Error;
    const cause = e.cause instanceof Error ? ` (${e.cause.message})` : "";
    throw new Error(`Database migration failed: ${e.message.replace(/\s+/g, " ").trim()}${cause}`, { cause: err });
  }
  return retryOverlaps(db);
}

// Survives Next.js dev hot reloads, so we keep a single pool per process.
const globalForDb = globalThis as unknown as { __expensesDb?: Promise<DB>; __expensesDemoLineLogged?: boolean };

/** The process-wide database, connected and migrated on first use. Concurrent first calls share one attempt. */
export function getDb(): Promise<DB> {
  if (!globalForDb.__expensesDb) {
    const attempt = createDatabase().then(async (db) => {
      // Only inside the Next.js server: the seed and reset scripts print the line themselves, at the right moment.
      if (process.env.NEXT_RUNTIME) await logDemoLogin(db);
      return db;
    });
    globalForDb.__expensesDb = attempt;
    attempt.catch(() => {
      if (globalForDb.__expensesDb === attempt) globalForDb.__expensesDb = undefined;
    });
  }
  return globalForDb.__expensesDb;
}

/**
 * Outside production, once per process: if a user with user ID `demo` exists, print how to sign in as it
 * (`demoLoginLine`). Never throws: it is a hint, not part of opening the database.
 */
export async function logDemoLogin(db: DB, nodeEnv: string | undefined = process.env.NODE_ENV): Promise<boolean> {
  if (nodeEnv === "production" || globalForDb.__expensesDemoLineLogged) return false;
  try {
    const [demo] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, DEMO_USER.username))
      .limit(1);
    if (!demo) return false;
    globalForDb.__expensesDemoLineLogged = true;
    console.log(demoLoginLine());
    return true;
  } catch {
    return false;
  }
}

/** Replace the process-wide database (tests use this with `createTestDatabase()`). */
export function setDb(db: DB | undefined): void {
  globalForDb.__expensesDb = db ? Promise.resolve(db) : undefined;
}

export { schema };
