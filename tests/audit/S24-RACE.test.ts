// Two requests of one account that overlap. PGlite has one connection, so what only a real Postgres shows (RACE-1 to
// RACE-3) is proved in e2e/overlapping.spec.ts; here is the retry itself.
import { describe, expect, it } from "vitest";
import { retryOverlaps, type DB } from "@/db";

const failure = (code: string) => Object.assign(new Error("Failed query"), { cause: Object.assign(new Error("db"), { code }) });

function stub(failures: unknown[]) {
  let calls = 0;
  const transaction = async (run: (tx: unknown) => Promise<unknown>) => {
    calls++;
    const next = failures.shift();
    if (next) throw next;
    return run({});
  };
  return { db: retryOverlaps({ transaction } as unknown as Pick<DB, "transaction">), calls: () => calls };
}

describe("a transaction that lost to an overlapping one", () => {
  it("RACE-2: one cancelled to end a deadlock runs again", async () => {
    const { db, calls } = stub([failure("40P01"), failure("40P01")]);
    expect(await db.transaction(async () => "done")).toBe("done");
    expect(calls()).toBe(3);
  });

  it("RACE-3: one refused by a foreign key runs again, so the service's own check can answer", async () => {
    const { db, calls } = stub([failure("23503")]);
    expect(await db.transaction(async () => "done")).toBe("done");
    expect(calls()).toBe(2);
  });

  it("RACE-2: it gives up after five attempts, and never repeats any other error", async () => {
    const stuck = stub([1, 2, 3, 4, 5, 6].map(() => failure("40P01")));
    await expect(stuck.db.transaction(async () => "done")).rejects.toThrow("Failed query");
    expect(stuck.calls()).toBe(5);
    const other = stub([failure("23505")]);
    await expect(other.db.transaction(async () => "done")).rejects.toThrow("Failed query");
    expect(other.calls()).toBe(1);
  });
});
