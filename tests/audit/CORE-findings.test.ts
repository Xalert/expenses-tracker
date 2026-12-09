// Audit proofs (CORE): each `it` asserts the correct behaviour and fails today. Named by finding ID.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { compareCategoryNames } from "@/lib/category-order";
import { formatMoney, parseAmount } from "@/lib/money";
import { sortTagNames } from "@/lib/tags";
import { changeCategoryKind, deleteCategory, listCategoriesWithUsage } from "@/server/categories";
import { createTransaction } from "@/server/transactions";
import { createTransfer, getTransfer, updateTransfer } from "@/server/transfers";
import { createWalletGroup } from "@/server/wallet-groups";
import { archiveWallet, createWallet, getWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

let db: DB;
let user: Awaited<ReturnType<typeof makeUser>>;

beforeEach(async () => {
  db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
});

describe("CORE findings", () => {
  it("CORE-1: in a group scope, a category used in another group is reported unused, but removing it or switching its kind is refused", async () => {
    const business = await createWalletGroup(user.id, { name: "Business" });
    const personal = await createWallet(user.id, { name: "Cash", currency: "EUR", initialBalanceMinor: 0 }); // default group
    await createTransaction(user.id, {
      walletId: personal.id,
      kind: "expense",
      categoryId: user.cat("Food"),
      amountMinor: 500,
      date: "2026-11-01",
    });
    // What /categories renders with "Business" selected (src/app/(app)/categories/page.tsx).
    const food = (await listCategoriesWithUsage(user.id, { month: "2026-11", groupId: business.id })).find(
      (c) => c.id === user.cat("Food"),
    )!;
    // The services refuse both actions the row offers for an "unused" category.
    await expect(deleteCategory(user.id, food.id)).rejects.toThrow(/is used by 1 transaction/);
    await expect(changeCategoryKind(user.id, food.id, { kind: "income" })).rejects.toThrow(/is used by 1 transaction/);
    // category-row.tsx gates "Remove" (plain vs. move-and-remove) and "Make it an income category" on
    // transactionCount + recurringCount; it must reflect the account-wide use the services check.
    expect(food.transactionCount + food.recurringCount).toBeGreaterThan(0);
  });

  it("CORE-2: editing a transfer may swap its two wallets even when one of them is archived", async () => {
    const a = await createWallet(user.id, { name: "A", currency: "EUR", initialBalanceMinor: 0 });
    const b = await createWallet(user.id, { name: "B", currency: "EUR", initialBalanceMinor: 0 });
    const t = await createTransfer(user.id, { fromWalletId: a.id, toWalletId: b.id, amountMinor: 100, date: "2026-11-01" });
    await archiveWallet(user.id, a.id);
    // Fixing a transfer entered the wrong way round: both wallets already belong to it.
    await updateTransfer(user.id, t.id, { fromWalletId: b.id, toWalletId: a.id, amountMinor: 100, date: "2026-11-01" });
    expect((await getTransfer(user.id, t.id))!.from.walletId).toBe(b.id);
  });

  it("CORE-3: tags are ordered by code point, like categories (SPEC Tags: 'name lower-cased by code point')", () => {
    // U+FF21 (fullwidth A) < U+1F600 (emoji) by code point; UTF-16 code units put the emoji (0xD83D…) first.
    expect(compareCategoryNames("Ａ", "😀")).toBeLessThan(0);
    expect(sortTagNames(["😀", "Ａ"])).toEqual(["Ａ", "😀"]);
  });

  it("CORE-4: an amount the services accept keeps its exact value in a balance and when formatted", async () => {
    // parseAmount / assertPositiveAmount / assertInitialBalance accept anything up to Number.MAX_SAFE_INTEGER minor.
    expect(parseAmount("90071992547409.91", "EUR")).toBe(9007199254740991);
    expect(formatMoney(9007199254740991, "EUR")).toBe("€90,071,992,547,409.91");
    const w = await createWallet(user.id, { name: "Big", currency: "EUR", initialBalanceMinor: 9007199254740991 });
    await createTransaction(user.id, { walletId: w.id, kind: "income", categoryId: user.cat("Salary"), amountMinor: 2, date: "2026-11-01" });
    const got = (await getWallet(user.id, w.id, { balanceOn: "2026-12-31" }))!;
    // 9007199254740993 cannot be a JS number: the balance must be refused or kept exact, not silently rounded.
    expect(Number.isSafeInteger(got.balanceMinor)).toBe(true);
  });

  it("CORE-5: '1,500' typed for a three-decimal currency is not silently read as 1.500", () => {
    // For EUR / USD the same text is refused (three decimals); for KWD / BHD / OMR / JOD / TND it becomes 1.5 dinars.
    expect(parseAmount("1,500", "EUR")).toBeNull();
    expect(parseAmount("1,500", "KWD")).not.toBe(1500);
  });
});
