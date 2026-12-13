import { sql } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { IMPORT_MAX_BACKUP_BYTES, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "@/lib/constants";
import { buildBackup } from "@/server/export";
import { previewImport, runImport } from "@/server/import";
import { expandUploads } from "@/server/import-upload";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
beforeEach(async () => {
  db = await useFreshDb();
});

const upload = (name: string, data: string | Uint8Array) => ({ name, bytes: typeof data === "string" ? strToU8(data) : data });
/** A backup's opening, as the app writes it, padded to `bytes` (the size checks run before the content is parsed). */
const backupOfSize = (bytes: number) => {
  const head = `{\n  "app": "expenses-tracker",\n  "version": 1,\n  "note": "`;
  return head + "x".repeat(bytes - head.length - 3) + `"}\n`;
};

describe("IMPEXP backup size", () => {
  it("IMPEXP-4: the app's own backup of an account at the 50 000-entry limit can be imported again", async () => {
    const u = await makeUser(db, "a@example.com");
    const w = await createWallet(u.id, { name: "Main", currency: "EUR", initialBalanceMinor: 0 });
    const N = IMPORT_MAX_ROWS;
    // Seeded in one statement (row-by-row inserts would take most of the test's time).
    await db.execute(sql`
      insert into transactions (user_id, wallet_id, kind, category_id, amount_minor, date, note)
      select ${u.id}, ${w.id}, 'expense', ${u.cat("Food")}, 1000 + i % 5000,
             '2025-' || lpad((i % 12 + 1)::text, 2, '0') || '-' || lpad((i % 28 + 1)::text, 2, '0'),
             'Groceries at the corner shop'
      from generate_series(0, ${N - 1}) as i`);
    // Exactly what GET /api/export/backup sends: well over the 5 MB limit of every other selection.
    const body = JSON.stringify(await buildBackup(u.id), null, 2) + "\n";
    expect(Buffer.byteLength(body)).toBeGreaterThan(IMPORT_MAX_BYTES);
    // The upload path: the plain file and the same backup zipped.
    const plain = expandUploads([upload("expenses-tracker-backup.json", body)]);
    const zipped = expandUploads([upload("backup.zip", zipSync({ "expenses-tracker-backup.json": strToU8(body) }))]);
    expect(plain).toMatchObject({ ok: true });
    expect(zipped).toMatchObject({ ok: true });
    const other = await makeUser(db, "b@example.com");
    const files = [{ name: "expenses-tracker-backup.json", text: body }];
    const p = await previewImport(other.id, files);
    expect({ problems: p.problems, transactionsToAdd: p.transactionsToAdd }).toEqual({ problems: [], transactionsToAdd: N });
    const r = await runImport(other.id, files);
    expect(r.imported).toBe(true);
  }, 60_000);

  it("IMPEXP-4: a backup over its own limit is refused with the sizes, without the advice to split it", async () => {
    const u = await makeUser(db, "a@example.com");
    const big = backupOfSize(IMPORT_MAX_BACKUP_BYTES + 1);
    const p = await previewImport(u.id, [{ name: "backup.json", text: big }]);
    expect(p.problems.map((x) => x.message)).toEqual(["The backup is 64.1 MB; a backup can be at most 64 MB."]);
    // Zipped: refused from the size the zip declares, before inflating.
    const zip = zipSync({ "backup.json": strToU8(big) }, { level: 1 });
    expect(expandUploads([upload("backup.zip", zip)])).toEqual({
      ok: false,
      error: "The backup in “backup.zip” is 64.1 MB once unpacked; a backup can be at most 64 MB.",
    });
  });

  it("IMPEXP-4: every other selection keeps the 5 MB limit, checked before anything is parsed", async () => {
    const u = await makeUser(db, "a@example.com");
    const csv = "date,type,wallet,currency,amount,category\n" + "x".repeat(IMPORT_MAX_BYTES);
    const started = performance.now();
    const p = await previewImport(u.id, [{ name: "big.csv", text: csv }]);
    expect(p.problems.map((x) => x.message)).toEqual([
      "The file is larger than 5 MB. Split it into smaller files and import them one by one.",
    ]);
    // A large CSV is refused by its size alone (well under the time parsing it would take).
    const huge = "date,type\n" + "x".repeat(60 * 1024 * 1024);
    expect((await previewImport(u.id, [{ name: "huge.csv", text: huge }])).problems[0].message).toMatch(/larger than 5 MB/);
    expect(performance.now() - started).toBeLessThan(2_000);
    // A JSON file that is not a backup, a backup chosen with another file, and a backup-sized CSV renamed .json in a zip.
    expect((await previewImport(u.id, [{ name: "a.json", text: `{"x": "${"y".repeat(IMPORT_MAX_BYTES)}"}` }])).problems[0].message).toMatch(
      /larger than 5 MB/,
    );
    const backup = backupOfSize(IMPORT_MAX_BYTES + 1);
    expect(
      (await previewImport(u.id, [{ name: "b.json", text: backup }, { name: "c.csv", text: "date\n" }])).problems[0].message,
    ).toBe("The selected files are larger than 5 MB in total. Import them in smaller groups.");
    expect(expandUploads([upload("two.zip", zipSync({ "b.json": strToU8(backup), "c.csv": strToU8("date\n") }))])).toEqual({
      ok: false,
      error: "The files in “two.zip” are larger than 5 MB in total once unpacked. Import them in smaller groups.",
    });
    // REVIEW-6: the lone zipped .json gets the backup limit only when its first bytes start like a backup.
    const renamed = zipSync({ "data.json": strToU8(csv) });
    expect(expandUploads([upload("data.zip", renamed)])).toEqual({
      ok: false,
      error: "The files in “data.zip” are larger than 5 MB in total once unpacked. Import them in smaller groups.",
    });
  });
});
