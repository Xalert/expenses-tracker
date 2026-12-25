// Sweep 2026-12-24, area WEB: a refused action must say why. The refusals are the real answers of the Server Actions
// (services on PGlite); each is then handed to the component that ran the action, as `useActionState` would, and the
// component is rendered to HTML. Each `it` asserts the correct behaviour.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FormState } from "@/lib/form";

const forced = vi.hoisted(() => ({ state: {} as unknown, open: false }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useActionState: () => [forced.state, () => {}, false],
    // The group's "Edit" panel opens on a click: rendered open here.
    useState: <S,>(initial: S | (() => S)) =>
      forced.open && initial === false ? [true, () => {}] : react.useState(initial),
  };
});
const session = vi.hoisted(() => ({ userId: 0 }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: session.userId, timeZone: "UTC" }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {} }), redirect: () => {} }));

import { BudgetForm } from "@/components/categories/budget-form";
import { ActionButton } from "@/components/wallets/action-button";
import { ArchivedGroupEditor } from "@/components/wallets/groups-card";
import { changeCategoryKind } from "@/server/categories";
import { archiveWalletGroup, createWalletGroup, deleteWalletGroup, listWalletGroups } from "@/server/wallet-groups";
import { createWallet, deleteWallet } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const { archiveGroupAction, archiveWalletAction, renameGroupAction } = await import("@/app/(app)/wallets/actions");
const { setBudgetAction } = await import("@/app/(app)/categories/actions");

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
const noop = async (s: FormState) => s;

/** The reason in a refused action's answer. */
function reason(state: FormState): string {
  expect(state.ok).not.toBe(true);
  const text = state.message ?? Object.values(state.fieldErrors ?? {})[0];
  expect(text).toBeTruthy();
  return text!;
}

/** The component's HTML once its action answered `state`. */
function render(state: FormState, node: React.ReactNode, open = false): string {
  Object.assign(forced, { state, open });
  try {
    return renderToStaticMarkup(node);
  } finally {
    Object.assign(forced, { state: {}, open: false });
  }
}

let user: Awaited<ReturnType<typeof makeUser>>;
let personal: number;
let business: number;

beforeEach(async () => {
  const db = await useFreshDb();
  user = await makeUser(db, "alice@example.com");
  session.userId = user.id;
  personal = (await listWalletGroups(user.id))[0].id;
  business = (await createWalletGroup(user.id, { name: "Business" })).id;
});

describe("S24-WEB: a refused action says why", () => {
  it("WEB-3: the one-click buttons of a wallet or a group, the group's Edit form and the budget form show the refusal", async () => {
    const button = <ActionButton action={noop} label="Archive" about={["The wallet “Cash”", "archived"]} />;

    // Two groups on the page; the other one was archived in another tab, so this is the last one.
    await archiveWalletGroup(user.id, business);
    const last = await archiveGroupAction(personal);
    expect(reason(last)).toMatch(/^You need at least one group that is not archived/);
    expect.soft(render(last, button)).toContain(reason(last));

    // A wallet deleted in another tab.
    const gone = (await createWallet(user.id, { name: "Gone", currency: "EUR", initialBalanceMinor: 0, groupId: personal })).id;
    await deleteWallet(user.id, gone);
    const wallet = await archiveWalletAction(gone);
    expect.soft(render(wallet, button)).toContain(reason(wallet));

    // A group deleted in another tab.
    await deleteWalletGroup(user.id, business);
    const renamed = await renameGroupAction(business, {}, fd({ name: "Work", color: "" }));
    const editor = <ArchivedGroupEditor group={{ id: business, name: "Business", walletCount: 0 }} />;
    expect(render({}, editor, true)).toContain("Name of “Business”"); // the form is open
    expect.soft(render(renamed, editor, true)).toContain(reason(renamed));

    // A budget on a category that became an income category in another tab.
    const food = user.cat("Food");
    await changeCategoryKind(user.id, food, { kind: "income" });
    const budget = await setBudgetAction(food, {}, fd({ amount: "100", currency: "EUR" }));
    const form = <BudgetForm target={food} subject="Food" budget={undefined} currencies={["EUR"]} defaultCurrency="EUR" onDone={() => {}} />;
    expect(render({}, form)).toContain("Monthly budget for “Food”");
    expect.soft(render(budget, form)).toContain(reason(budget));
  });
});
