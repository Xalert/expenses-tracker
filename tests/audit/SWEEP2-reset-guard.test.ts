import dns from "node:dns/promises";
import { describe, expect, it } from "vitest";
import { parse } from "pg-connection-string";

// What `pg` connects to for each URL (pg-connection-string's parse, then the OS resolver for the host): the
// development Postgres's published port on this machine's loopback, database `expenses`. The guard must call every one
// of them "may be the default dev database", or `db:reset -- --yes` wipes the owner's real data.
const LOOPBACK_SPELLINGS = [
  "postgres://expenses:expenses@127.1:5433/expenses",
  "postgres://expenses:expenses@2130706433:5433/expenses",
  "postgres://expenses:expenses@0x7f.1:5433/expenses",
  "postgres://expenses:expenses@0:5433/expenses",
  "postgres://expenses:expenses@localhost.:5433/expenses",
  "postgres://expenses:expenses@[::ffff:127.0.0.1]:5433/expenses",
  "postgres://expenses:expenses@db.example:5433/expenses?host=127.1",
];

describe("SWEEP2 mayBeDefaultDevDatabase vs what pg connects to", () => {
  it.each(LOOPBACK_SPELLINGS)("SWEEP2-3: %s may be the default dev database", async (url) => {
    const target = parse(url);
    expect({ port: target.port, database: target.database }).toEqual({ port: "5433", database: "expenses" });
    const { address } = await dns.lookup(target.host ?? "");
    expect(address).toMatch(/^(127\.|::1$|::ffff:7f00:1$|0\.0\.0\.0$)/); // pg would reach this machine
    const { mayBeDefaultDevDatabase } = await import("../../scripts/reset-password.mjs");
    expect(mayBeDefaultDevDatabase(url, {})).toBe(true);
  });
});
