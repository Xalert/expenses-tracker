/**
 * OPS-1: `npm run db:reset -- --clean --yes` must refuse (ask) for the default dev database however its URL is
 * spelled. scripts/reset.ts compares DATABASE_URL with DEFAULT_DEV_DATABASE_URL as a plain string, so another
 * spelling of the same database counts as "explicit" and the wipe runs without a prompt.
 * Nothing here touches a database: @/db's getDb and the maintenance functions are mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  wipeAllData: vi.fn(async () => [{ table: "users", rows: 3 }]),
  countRows: vi.fn(async () => [{ table: "users", rows: 3 }]),
}));

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return { ...actual, getDb: vi.fn(async () => ({})) };
});
vi.mock("@/server/maintenance", () => ({
  assertNotProduction: () => {},
  countRows: mocks.countRows,
  wipeAllData: mocks.wipeAllData,
  seedDemoData: vi.fn(),
}));

async function runReset(databaseUrl: string): Promise<number[]> {
  const codes: number[] = [];
  let exited!: () => void;
  const done = new Promise<void>((r) => (exited = r));
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    codes.push(code ?? 0);
    exited();
    if (codes.length === 1) throw new Error(`process.exit(${code})`);
    return undefined as never;
  }) as typeof process.exit);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.DATABASE_URL = databaseUrl;
  process.argv = [process.argv[0], "scripts/reset.ts", "--clean", "--yes"];
  vi.resetModules();
  await import("../../scripts/reset");
  await done;
  await new Promise((r) => setTimeout(r, 10));
  return codes;
}

describe("OPS-1 db:reset --yes guard", () => {
  const argv = process.argv;
  const url = process.env.DATABASE_URL;
  beforeEach(() => {
    mocks.wipeAllData.mockClear();
  });
  afterEach(() => {
    process.argv = argv;
    process.env.DATABASE_URL = url;
    vi.restoreAllMocks();
  });

  it("control: the exact default URL is refused without a terminal", async () => {
    const codes = await runReset("postgres://expenses:expenses@localhost:5433/expenses");
    expect(mocks.wipeAllData).not.toHaveBeenCalled();
    expect(codes[0]).toBe(1);
  });

  it.each([
    "postgresql://expenses:expenses@localhost:5433/expenses",
    "postgres://expenses:expenses@127.0.0.1:5433/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses?sslmode=disable",
    "postgres://expenses:expenses@LOCALHOST:5433/expenses",
  ])("OPS-1: %s (the same default database) is refused too", async (spelling) => {
    await runReset(spelling);
    expect(mocks.wipeAllData).not.toHaveBeenCalled();
  });

  it.each([
    "postgres://expenses:expenses@localhost:5432/expenses",
    "postgres://expenses:expenses@localhost/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses_demo",
  ])("OPS-1: %s (a scratch database) is still reset with --yes", async (scratch) => {
    const codes = await runReset(scratch);
    expect(mocks.wipeAllData).toHaveBeenCalledOnce();
    expect(codes[0]).toBe(0);
  });
});

describe("OPS-1 reset-password.mjs guard", () => {
  it.each([
    "postgresql://expenses:expenses@localhost:5433/expenses",
    "postgres://expenses:expenses@127.0.0.1:5433/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses?sslmode=disable",
    "postgres://expenses:expenses@[::1]:5433/expenses",
    "garbage",
  ])("OPS-1: databaseUrlProblem refuses %s (the default dev database)", async (spelling) => {
    const { databaseUrlProblem } = await import("../../scripts/reset-password.mjs");
    expect(databaseUrlProblem(spelling, "development")).not.toBeNull();
  });

  it.each(["postgres://expenses:expenses@localhost:5433/expenses_demo", "postgres://expenses:expenses@localhost:5432/expenses"])(
    "OPS-1: databaseUrlProblem accepts %s",
    async (url) => {
      const { databaseUrlProblem } = await import("../../scripts/reset-password.mjs");
      expect(databaseUrlProblem(url, "development", {})).toBeNull();
    },
  );
});

describe("OPS-1 mayBeDefaultDevDatabase (shared by db:reset and reset-password.mjs)", () => {
  const env = {}; // no PG* variables, no USER: only the URL decides

  it.each([
    "postgres://expenses:expenses@localhost:5433/expenses",
    "postgresql://expenses:expenses@localhost:5433/expenses",
    "postgres://expenses:expenses@127.0.0.1:5433/expenses",
    "postgres://expenses:expenses@127.0.0.2:5433/expenses",
    "postgres://expenses:expenses@[::1]:5433/expenses",
    "postgres://expenses:expenses@0.0.0.0:5433/expenses",
    "postgres://expenses:expenses@LocalHost:5433/expenses",
    "postgres://someone:else@localhost:5433/expenses",
    "postgres://localhost:5433/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses?sslmode=disable&application_name=x",
    "postgres://expenses:expenses@localhost:5433/%65xpenses",
    "postgres://expenses:expenses@localhost:5433/expenses?dbname=expenses_demo",
    "postgres://expenses:expenses@localhost:5433/expenses?database=expenses_demo",
    "postgres://expenses:expenses@db.example:5432/expenses?host=localhost&port=5433",
    "postgres://expenses:expenses@localhost:5433",
    "postgres://expenses:expenses@localhost:5433/",
    "  postgres://expenses:expenses@localhost:5433/expenses  ",
    // REVIEW-4: the host is not looked at (127.1, a hostname or a LAN address reach the same server).
    "postgres://expenses:expenses@db.example:5433/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses?host=db.example",
  ])("OPS-1: %s may be the default dev database", async (url) => {
    const { mayBeDefaultDevDatabase } = await import("../../scripts/reset-password.mjs");
    expect(mayBeDefaultDevDatabase(url, env)).toBe(true);
  });

  it.each(["not a url", "localhost:5433/expenses", "mysql://expenses@localhost:5433/expenses", "postgres://u@localhost:5433/%zz", "postgres://u@%2Ftmp:5433/expenses", ""])(
    "OPS-1: an unreadable URL (%j) counts as possibly the default (ask / refuse)",
    async (url) => {
      const { mayBeDefaultDevDatabase } = await import("../../scripts/reset-password.mjs");
      expect(mayBeDefaultDevDatabase(url, env)).toBe(true);
    },
  );

  it.each([
    "postgres://expenses:expenses@localhost:5432/expenses",
    "postgres://expenses:expenses@localhost/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses_demo",
    "postgres://expenses:expenses@localhost:5433/expenses2",
    "postgres://expenses:expenses@localhost:5433/scratch?sslmode=disable",
    "postgres://expenses:expenses@localhost:5433/expenses?port=5434",
    "postgres://other@localhost:5433",
  ])("OPS-1: %s is another database (usable with --yes)", async (url) => {
    const { mayBeDefaultDevDatabase } = await import("../../scripts/reset-password.mjs");
    expect(mayBeDefaultDevDatabase(url, env)).toBe(false);
  });

  it("OPS-1: PG* variables fill in what the URL leaves out, as pg does", async () => {
    const { mayBeDefaultDevDatabase } = await import("../../scripts/reset-password.mjs");
    expect(mayBeDefaultDevDatabase("postgres://u@localhost/expenses", { PGPORT: "5433" })).toBe(true);
    expect(mayBeDefaultDevDatabase("postgres:///expenses?port=5433", { PGHOST: "db.example" })).toBe(true); // REVIEW-4: any host
    expect(mayBeDefaultDevDatabase("postgres:///expenses?port=5433", {})).toBe(true);
    expect(mayBeDefaultDevDatabase("postgres://u@localhost:5433", { PGDATABASE: "expenses" })).toBe(true);
    expect(mayBeDefaultDevDatabase("postgres://u@localhost:5433", { PGDATABASE: "expenses_demo" })).toBe(false);
  });

  it.each([
    "postgres://expenses:expenses@127.0.0.1:5433/%65xpenses?sslmode=disable",
    "postgresql://a:b@db.example:5432/x?host=localhost&port=5433",
    "postgres://expenses:expenses@localhost:5433/expenses?dbname=expenses_demo",
    "postgres://expenses:expenses@[::1]:5433/expenses",
    "postgres://expenses:expenses@localhost:5433",
  ])("OPS-1: the guard sees the target pg-connection-string resolves for %s", async (url) => {
    const { databaseTarget } = await import("../../scripts/reset-password.mjs");
    const { parse } = await import("pg-connection-string");
    const pg = parse(url);
    const ours = databaseTarget(url, {});
    expect(ours?.host).toBe(pg.host);
    expect(ours?.port).toBe(Number(pg.port));
    expect(ours?.database).toBe(pg.database ?? pg.user);
  });
});
