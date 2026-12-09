// The wallet Server Actions behind the New / Edit wallet pages: a save redirects to the wallet (a `mode=dialog`
// field, from when these were dialogs, changes nothing). Next's request APIs are mocked; the services run for real.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWalletGroup, getDefaultGroupId, listWalletGroups } from "@/server/wallet-groups";
import { createWallet, getWallet, listWallets } from "@/server/wallets";
import { getDb } from "@/db";
import { makeUser, useFreshDb } from "./helpers";

const session = vi.hoisted(() => ({ userId: 0 }));
const next = vi.hoisted(() => ({ revalidated: [] as unknown[][] }));

vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: session.userId }) }));
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => {
    next.revalidated.push(args);
  },
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const { createGroupAction, createWalletAction, moveWalletsToGroupAction, updateWalletAction } = await import(
  "@/app/(app)/wallets/actions"
);

function fd(entries: [string, string][]): FormData {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof RedirectSignal) return err.url;
    throw err;
  }
  throw new Error("expected a redirect");
}

let user: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  const db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
  session.userId = user.id;
  next.revalidated = [];
});

describe("createWalletAction", () => {
  it("creates the wallet and redirects to it", async () => {
    const url = await redirectOf(
      createWalletAction({}, fd([["name", "Probe"], ["currency", "chf"], ["initialBalance", "12.50"]])),
    );
    const wallets = await listWallets(user.id);
    expect(wallets).toEqual([expect.objectContaining({ name: "Probe", currency: "CHF", initialBalanceMinor: 1250 })]);
    expect(url).toBe(`/wallets/${wallets[0].id}`);
    expect(next.revalidated).toEqual([["/"], ["/wallets"], [`/wallets/${wallets[0].id}`]]);
  });

  it("takes the typed code over the pill when both are posted, and the pill when the code is empty", async () => {
    // The form posts the pill first, then the text input (both named `currency`).
    await redirectOf(createWalletAction({}, fd([["name", "A"], ["currency", "EUR"], ["currency", "chf"]])));
    await redirectOf(createWalletAction({}, fd([["name", "B"], ["currency", "USD"], ["currency", "  "]])));
    expect((await listWallets(user.id)).map((w) => [w.name, w.currency])).toEqual([
      ["A", "CHF"],
      ["B", "USD"],
    ]);
  });

  it("a posted mode=dialog changes nothing: the save still redirects", async () => {
    // The wallet forms were dialogs that posted this field and got `{ ok: true }` back. They are pages now (LIVE2-1).
    const url = await redirectOf(createWalletAction({}, fd([["mode", "dialog"], ["name", "Cash"], ["currency", "EUR"]])));
    const id = (await listWallets(user.id))[0].id;
    expect(url).toBe(`/wallets/${id}`);
    expect(await redirectOf(updateWalletAction(id, {}, fd([["mode", "dialog"], ["name", "Pocket"]])))).toBe(`/wallets/${id}`);
  });

  it("returns field errors with the chosen currency echoed, saving nothing", async () => {
    const state = await createWalletAction(
      {},
      fd([["name", ""], ["currency", "EUR"], ["currency", "xyz"], ["initialBalance", "1"]]),
    );
    expect(state.ok).toBeUndefined();
    expect(state.fieldErrors).toMatchObject({ name: "Enter a name.", currency: "Choose a currency." });
    expect(state.values).toMatchObject({ currency: "XYZ", initialBalance: "1" });
    expect(next.revalidated).toEqual([]);
    expect(await listWallets(user.id)).toHaveLength(0);

    const jpy = await createWalletAction({}, fd([["name", "Tokyo"], ["currency", "JPY"], ["initialBalance", "1.5"]]));
    expect(jpy.fieldErrors?.initialBalance).toMatch(/whole amount in JPY/);
  });
});

describe("updateWalletAction", () => {
  let id: number;
  beforeEach(async () => {
    id = (await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 })).id;
  });

  it("saves and redirects to the wallet", async () => {
    const url = await redirectOf(updateWalletAction(id, {}, fd([["name", "Pocket"], ["initialBalance", "-3"]])));
    expect(url).toBe(`/wallets/${id}`);
    expect(next.revalidated).toEqual([["/"], ["/wallets"], [`/wallets/${id}`]]);
    expect(await getWallet(user.id, id)).toMatchObject({ name: "Pocket", initialBalanceMinor: -300, currency: "EUR" });
  });

  it("an empty initial balance saves as 0", async () => {
    expect(await redirectOf(updateWalletAction(id, {}, fd([["name", "Pocket"], ["initialBalance", ""]])))).toBe(`/wallets/${id}`);
    expect((await getWallet(user.id, id))?.initialBalanceMinor).toBe(0);
  });

  it("echoes errors and treats another user's wallet as missing", async () => {
    const bad = await updateWalletAction(id, {}, fd([["name", " "], ["initialBalance", "x"]]));
    expect(Object.keys(bad.fieldErrors ?? {}).sort()).toEqual(["initialBalance", "name"]);
    expect((await getWallet(user.id, id))?.name).toBe("Cash");

    const other = await makeUser(await getDb(), "bob@example.com");
    session.userId = other.id;
    const state = await updateWalletAction(id, {}, fd([["name", "Mine"]]));
    expect(state.message).toBe("Wallet not found.");
    expect(next.revalidated).toEqual([]);
  });
});

describe("moveWalletsToGroupAction", () => {
  let business: number;
  let ids: number[];
  beforeEach(async () => {
    business = (await createWalletGroup(user.id, { name: "Business" })).id;
    ids = [];
    for (const name of ["Card", "Bank", "Cash", "Shop"]) {
      ids.push((await createWallet(user.id, { name, currency: "EUR", initialBalanceMinor: 0 })).id);
    }
  });
  const ticked = (list: number[]) => fd(list.map((id) => ["walletIds", String(id)]));

  it("names the wallet for one, counts several, and says when nothing changed", async () => {
    expect(await moveWalletsToGroupAction(business, {}, ticked([ids[0]]))).toEqual({ ok: true, message: "Moved Card to Business." });
    expect(next.revalidated).toEqual([["/", "layout"]]);
    // Card is already there: only the three others count.
    expect(await moveWalletsToGroupAction(business, {}, ticked(ids))).toEqual({ ok: true, message: "Moved 3 wallets to Business." });
    expect(await moveWalletsToGroupAction(business, {}, ticked(ids.slice(0, 2)))).toEqual({
      ok: true,
      message: "Those wallets are already in Business.",
    });
    expect((await listWallets(user.id)).every((w) => w.groupId === business)).toBe(true);
  });

  it("puts the errors on walletIds and echoes the ticks, moving nothing", async () => {
    const personal = await getDefaultGroupId(user.id);
    const none = await moveWalletsToGroupAction(business, {}, fd([]));
    expect(none.fieldErrors).toEqual({ walletIds: "Choose at least one wallet." });
    const junk = await moveWalletsToGroupAction(business, {}, fd([["walletIds", String(ids[0])], ["walletIds", "x"]]));
    expect(junk.fieldErrors).toEqual({ walletIds: "Choose at least one wallet." });
    expect(junk.values?.walletIds).toBe(`${ids[0]},x`);
    const missing = await moveWalletsToGroupAction(business, {}, ticked([ids[0], 999_999]));
    expect(missing.fieldErrors?.walletIds).toMatch(/not found/);
    expect(missing.values?.walletIds).toBe(`${ids[0]},999999`);
    expect(next.revalidated).toEqual([]);
    expect((await getWallet(user.id, ids[0]))!.groupId).toBe(personal);
    expect((await moveWalletsToGroupAction(999_999, {}, ticked([ids[0]]))).fieldErrors?.groupId).toBe("Group not found.");
  });
});

describe("createGroupAction with wallets", () => {
  it("keeps the plain message without wallets and counts them otherwise", async () => {
    expect(await createGroupAction({}, fd([["name", "Travel"]]))).toEqual({ ok: true, message: "Added the group “Travel”." });
    const a = (await createWallet(user.id, { name: "A", currency: "EUR", initialBalanceMinor: 0 })).id;
    const b = (await createWallet(user.id, { name: "B", currency: "EUR", initialBalanceMinor: 0 })).id;
    expect(await createGroupAction({}, fd([["name", "Work"], ["walletIds", String(a)]]))).toEqual({
      ok: true,
      message: "Added the group “Work” with 1 wallet.",
    });
    expect(
      await createGroupAction({}, fd([["name", "Business"], ["walletIds", String(a)], ["walletIds", String(b)]])),
    ).toEqual({ ok: true, message: "Added the group “Business” with 2 wallets." });
    const business = (await listWalletGroups(user.id)).find((g) => g.name === "Business")!;
    expect((await listWallets(user.id)).map((w) => w.groupId)).toEqual([business.id, business.id]);
  });

  it("a bad wallet creates no group and keeps the ticks", async () => {
    const a = (await createWallet(user.id, { name: "A", currency: "EUR", initialBalanceMinor: 0 })).id;
    const state = await createGroupAction({}, fd([["name", "Business"], ["walletIds", String(a)], ["walletIds", "999999"]]));
    expect(state.fieldErrors?.walletIds).toMatch(/not found/);
    expect(state.values).toMatchObject({ name: "Business", walletIds: `${a},999999` });
    expect((await listWalletGroups(user.id)).map((g) => g.name)).toEqual(["Personal"]);
  });
});
