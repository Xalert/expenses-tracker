// Second look of the sweep of 2026-12-24, area FORM: what a draft of the entry form keeps. What only a browser shows is
// in e2e/entry-form-late.spec.ts, under the same kind of finding IDs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftWasSaved, sanitizeDraft, takeEntryDraft } from "@/components/transactions/entry-draft";

const now = 1_800_000_000_000;
const offered = { kinds: ["expense", "income", "transfer"] as const, walletIds: [1, 2], categories: [{ id: 11, kind: "expense" }], now };

it("R2-FORM-16: a draft keeps as many tags as the field takes (1000 characters)", () => {
  const tags = Array.from({ length: 20 }, (_, i) => `a rather long tag number ${i + 10}`).join(", ");
  expect(tags.length).toBeGreaterThan(500);
  expect(tags.length).toBeLessThanOrEqual(1000);
  const draft = sanitizeDraft({ kind: "expense", savedAt: now, values: { amount: "12", tags } }, offered);
  expect(draft?.values).toEqual({ amount: "12", tags });
});

it("R2-FORM-19: without its wallet (archived meanwhile) a draft's amount would be one in another currency", () => {
  const draft = (kind: string, values: Record<string, string>) => sanitizeDraft({ kind, savedAt: now, values }, offered)?.values;
  expect(draft("expense", { amount: "12", walletId: "9", categoryId: "11", note: "taxi" })).toEqual({ categoryId: "11", note: "taxi" });
  expect(draft("transfer", { amount: "12", receivedAmount: "11", fromWalletId: "9", toWalletId: "2" })).toEqual({ receivedAmount: "11", toWalletId: "2" });
  expect(draft("transfer", { amount: "12", receivedAmount: "11", fromWalletId: "1", toWalletId: "9" })).toEqual({ amount: "12", fromWalletId: "1" });
});

describe("R2-FORM-9: a draft made while a save ran, once that has gone through", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    store.set("entry-draft:k", JSON.stringify({ kind: "expense", savedAt: now, values: { amount: "7", note: "lunch", tags: "work" } }));
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is gone when nothing was typed since", () => {
    draftWasSaved("k", new Set(["categoryId"]));
    expect(takeEntryDraft("k")).toBeNull();
  });

  it("keeps what was typed since, without what was saved", () => {
    draftWasSaved("k", new Set(["amount"]));
    expect(takeEntryDraft("k")).toMatchObject({ values: { amount: "7", tags: "work" } });
    expect(store.size).toBe(0);
    store.set("entry-draft:k", JSON.stringify({ values: { amount: "7", note: "lunch" } }));
    draftWasSaved("k", new Set(["amount"]));
    expect((takeEntryDraft("k") as { values: object }).values).toEqual({ amount: "7" });
  });
});
