import "server-only";
import { eq } from "drizzle-orm";
import type { DBOrTx } from "@/db";
import { users } from "@/db/schema";

/**
 * Hold the account's row for the rest of the transaction, so that two changes which read the account before they write
 * (an import looking for duplicates, a wallet group checking that its name is free) run one after the other. Locking the
 * rows they read would not do: a row the other one has just added is not there to be locked. NO KEY UPDATE, so that
 * entries saved meanwhile are not held up (their foreign key to the user takes KEY SHARE).
 */
export async function lockAccount(tx: DBOrTx, userId: number): Promise<void> {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
}
