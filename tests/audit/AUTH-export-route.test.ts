// Audit proofs (area AUTH): GET /api/export/transactions with out-of-range ids in the query.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { DB } from "@/db";
import type { CurrentUser } from "@/lib/auth";
import { makeUser, useFreshDb } from "../helpers";

const session = vi.hoisted(() => ({ user: null as CurrentUser | null }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => session.user }));

const { GET } = await import("@/app/api/export/transactions/route");

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

async function signIn() {
  const a = await makeUser(db, "a@example.com");
  session.user = { id: a.id, username: "a", email: null, firstName: null, lastName: null, displayName: "a", timeZone: null };
}

const status = (qs: string) =>
  GET(new NextRequest(`http://localhost/api/export/transactions?${qs}`)).then(
    (r) => r.status,
    (e: Error) => `threw: ${e.message}`,
  );

describe("AUTH audit: export route", () => {
  it("AUTH-4: wallet / group / category / tag ids past a Postgres integer do not crash the export", async () => {
    await signIn();
    // The list's parser accepts ids up to 15 digits; the export must drop (or 400) them like other invalid values.
    expect.soft(await status("wallet=99999999999")).toBe(200);
    expect.soft(await status("group=2147483648")).toBe(200);
    expect.soft(await status("category=99999999999")).toBe(200);
    expect.soft(await status("tag=99999999999")).toBe(200);
  });
});
