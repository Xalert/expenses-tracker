// Sweep 2026-12-24, area WEB: saving and deleting an entry or a transfer. Next's request APIs are mocked, the Server
// Actions and the services run for real. Two requests that overlap are replayed in one fixed order: a hook runs the second
// one at the point where it can commit (on two real connections: e2e/overlapping.spec.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: 0 }));

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: session.userId, timeZone: "UTC" }) }));

import type { DB } from "@/db";
import { createTransaction, deleteTransaction, getTransaction, listTransactions } from "@/server/transactions";
import { createTransfer, deleteTransfer, getTransfer } from "@/server/transfers";
import { createWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const { deleteTransactionAction, updateTransactionInlineAction, updateTransferInlineAction } = await import(
  "@/app/(app)/transactions/actions"
);

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

/** What a request answered: the action's state, "redirect <url>", or "threw: …" (a server error for the user). */
async function answer(request: Promise<unknown>): Promise<unknown> {
  try {
    return await request;
  } catch (err) {
    if (err instanceof RedirectSignal) return `redirect ${err.url}`;
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
    return `threw: ${(err as Error).message.split("\n")[0].slice(0, 60)}${cause}`;
  }
}

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;
let cash: number;
let card: number;

beforeEach(async () => {
  vi.restoreAllMocks();
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
  session.userId = user.id;
  cash = (await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 })).id;
  card = (await createWallet(user.id, { name: "Card", currency: "EUR", initialBalanceMinor: 0 })).id;
});

const addTransfer = () => createTransfer(user.id, { fromWalletId: cash, toWalletId: card, amountMinor: 500, date: "2026-12-01" });

describe("S24-WEB: saving and deleting", () => {
  /** Run `other` once, right after the next DB transaction has committed. */
  function afterCommit(other: () => Promise<unknown>) {
    const real = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementationOnce((async (...args: Parameters<typeof real>) => {
      const out = await real(...args);
      await other();
      return out;
    }) as typeof db.transaction);
  }

  it("WEB-8: an entry or a transfer deleted right after it was saved: the save answers what it saved, not nothing", async () => {
    const entry = await createTransaction(user.id, { walletId: cash, kind: "expense", categoryId: user.cat("Food"), amountMinor: 500, date: "2026-12-01" });
    afterCommit(() => deleteTransaction(user.id, entry.id));
    const entryForm = { kind: "expense", walletId: String(cash), categoryId: String(user.cat("Food")), amount: "2", date: "2026-12-02", note: "", tags: "" };
    expect(await answer(updateTransactionInlineAction(entry.id, {}, fd(entryForm)))).toMatchObject({ ok: true });
    expect(await getTransaction(user.id, entry.id)).toBeNull();

    const transfer = await addTransfer();
    afterCommit(() => deleteTransfer(user.id, transfer.id));
    const transferForm = { fromWalletId: String(cash), toWalletId: String(card), amount: "2", receivedAmount: "", date: "2026-12-02", note: "" };
    expect(await answer(updateTransferInlineAction(transfer.id, {}, fd(transferForm)))).toMatchObject({ ok: true });
    expect(await getTransfer(user.id, transfer.id)).toBeNull();
  });

  it("WEB-15: Delete with the id of a transfer's leg (a hand-made post) changes nothing and is no server error", async () => {
    const transfer = await addTransfer();
    const [leg] = (await listTransactions(user.id, { kind: "transfer" })).items;
    expect(await answer(deleteTransactionAction(fd({ id: String(leg.id), returnTo: "/transactions" })))).toMatch(/^redirect \/transactions/);
    expect(await getTransfer(user.id, transfer.id)).not.toBeNull();
  });
});
