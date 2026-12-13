// Audit proofs (CORE): each `it` asserts the correct behaviour and fails today. Named by finding ID.
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import { compareCategoryNames } from "@/lib/category-order";
import { MAX_AMOUNT_MINOR, amountTooLargeMessage, formatMoney, parseAmount } from "@/lib/money";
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

  it("CORE-4: amounts above MAX_AMOUNT_MINOR (10^13 minor units) are refused everywhere; the largest accepted formats exactly", async () => {
    expect(MAX_AMOUNT_MINOR).toBe(10 ** 13);
    // parseAmount: the cap itself is accepted, one minor unit more is refused (null, like other invalid input).
    expect(parseAmount("100,000,000,000.00", "EUR")).toBe(MAX_AMOUNT_MINOR);
    expect(parseAmount("-100000000000", "EUR", { allowNegative: true })).toBe(-MAX_AMOUNT_MINOR);
    expect(parseAmount("100000000000.01", "EUR")).toBeNull();
    expect(parseAmount("90071992547409.91", "EUR")).toBeNull();
    expect(parseAmount("10000000000001", "JPY")).toBeNull();
    // The forms tell "too large" apart from a precision problem.
    expect(amountTooLargeMessage("100000000000.01", "EUR")).toBe("The largest amount is €100,000,000,000.00.");
    expect(amountTooLargeMessage("12.345", "EUR")).toBeNull();
    expect(amountTooLargeMessage("12", "EUR")).toBeNull();
    // The largest accepted amounts format exactly.
    expect(formatMoney(MAX_AMOUNT_MINOR, "EUR")).toBe("€100,000,000,000.00");
    expect(formatMoney(MAX_AMOUNT_MINOR - 1, "EUR")).toBe("€99,999,999,999.99");
    expect(formatMoney(-MAX_AMOUNT_MINOR + 1, "JPY")).toBe("-¥9,999,999,999,999");

    // The services refuse anything above the cap (VALIDATION on the amount field).
    const field = (f: string) => expect.objectContaining({ code: "VALIDATION", field: f });
    await expect(
      createWallet(user.id, { name: "Big", currency: "EUR", initialBalanceMinor: -(MAX_AMOUNT_MINOR + 1) }),
    ).rejects.toThrow(field("initialBalance"));
    const w = await createWallet(user.id, { name: "Big", currency: "EUR", initialBalanceMinor: MAX_AMOUNT_MINOR });
    const usd = await createWallet(user.id, { name: "Usd", currency: "USD", initialBalanceMinor: 0 });
    await expect(
      createTransaction(user.id, { walletId: w.id, kind: "income", categoryId: user.cat("Salary"), amountMinor: MAX_AMOUNT_MINOR + 1, date: "2026-11-01" }),
    ).rejects.toThrow(field("amount"));
    await expect(
      createTransfer(user.id, { fromWalletId: w.id, toWalletId: usd.id, amountMinor: 1, receivedAmountMinor: MAX_AMOUNT_MINOR + 1, date: "2026-11-01" }),
    ).rejects.toThrow(field("receivedAmount"));
    await createTransaction(user.id, { walletId: w.id, kind: "income", categoryId: user.cat("Salary"), amountMinor: MAX_AMOUNT_MINOR, date: "2026-11-01" });
    const got = (await getWallet(user.id, w.id, { balanceOn: "2026-12-31" }))!;
    expect(got.balanceMinor).toBe(2 * MAX_AMOUNT_MINOR);
  });

  it("CORE-5 (known gap, see DECISIONS): '1,500' in a three-decimal currency is read as 1.500", () => {
    // SPEC "Money": a lone comma is always the decimal separator. For EUR / USD the same text is refused (three
    // decimals); for KWD / BHD / OMR / JOD / TND it becomes 1.5 dinars. Kept on purpose; this pins the behaviour.
    expect(parseAmount("1,500", "EUR")).toBeNull();
    expect(parseAmount("1,500", "KWD")).toBe(1500);
  });
});
