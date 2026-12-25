import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { previewImport, runImport } from "@/server/import";
import { listTransactions } from "@/server/transactions";
import { makeUser, useFreshDb } from "../helpers";

// The fourth round: the review of what the second and third rounds fixed. The others need a browser (e2e/r4-findings.spec.ts).

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

const HEAD = "date,type,wallet,currency,amount,category,note,tags";

describe("quotes between spaces (next to R3-8)", () => {
  it("R4-9: a cell in quotes with a space on both sides is one cell, or it is refused; never cut at the comma inside", async () => {
    const wrong: unknown[] = [];
    for (const [row, want] of [
      ['2026-03-01 , expense , Main , EUR , 5.00 , "Food, drinks" , lunch', ["Food, drinks", "lunch", []]],
      ['2026-03-01, expense, Main, EUR, 5.00, Food, "Lunch, big" ', ["Food", "Lunch, big", []]],
      ['2026-03-01 , expense , Main , EUR , 5.00 , "Food" , "Lunch" ', ["Food", "Lunch", []]],
    ] as const) {
      const file = `${HEAD}\n${row}`;
      if ((await previewImport(user.id, file)).problems.length > 0) continue; // refused, as before the fix for R3-8
      const other = await makeUser(db, `u${wrong.length}-${Math.random().toString(36).slice(2)}@example.com`);
      await runImport(other.id, file);
      const [t] = (await listTransactions(other.id)).items;
      const got = [t.categoryName, t.note, t.tags ?? []];
      if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push({ row, category: got[0], note: got[1], tags: got[2] });
    }
    expect(wrong).toEqual([]);
  });
});
