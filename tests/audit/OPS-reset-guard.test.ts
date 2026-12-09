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
  await import("../../scripts/reset.ts");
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
});

describe("OPS-1 reset-password.mjs guard", () => {
  it.each([
    "postgresql://expenses:expenses@localhost:5433/expenses",
    "postgres://expenses:expenses@127.0.0.1:5433/expenses",
    "postgres://expenses:expenses@localhost:5433/expenses?sslmode=disable",
  ])("OPS-1: databaseUrlProblem refuses %s (the default dev database)", async (spelling) => {
    const { databaseUrlProblem } = await import("../../scripts/reset-password.mjs");
    expect(databaseUrlProblem(spelling, "development")).not.toBeNull();
  });
});
