// Bug sweep of 2026-12-24, area IMP: the /data import panel and its two Server Actions. Next's request APIs and the
// group cookie are mocked; the services run for real. What needs a browser (IMP-6, PAGE-15) is in e2e/.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportPanel } from "@/components/data/import-panel";
import { PreviewCard } from "@/components/data/import-preview";
import { previewImport } from "@/server/import";
import { archiveWalletGroup, createWalletGroup } from "@/server/wallet-groups";
import { listWallets } from "@/server/wallets";
import { makeUser, useFreshDb } from "../helpers";

const request = vi.hoisted(() => ({ userId: 0, group: null as { id: number } | null }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: request.userId }) }));
vi.mock("@/lib/group-scope", () => ({ getGroupScope: async () => ({ selected: request.group }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back() {}, refresh() {}, push() {} }) }));

const { previewImportAction, runImportAction } = await import("@/app/(app)/data/actions");

const HEAD = "date,type,wallet,currency,amount,category,note";
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
let user: Awaited<ReturnType<typeof makeUser>>;
beforeEach(async () => {
  user = await makeUser(await useFreshDb(), "alice@example.com");
  Object.assign(request, { userId: user.id, group: null });
});

describe("S24 IMP panel", () => {
  it("IMP-12: the help text does not say that Spendee's dates are taken as written", () => {
    expect(text(renderToStaticMarkup(<ImportPanel />))).toContain("Entries are dated in your account’s time zone (Spendee writes UTC times)");
  });

  it("IMP-15: a file with only a header row is not called already imported", async () => {
    const card = async (...files: string[]) =>
      text(renderToStaticMarkup(<PreviewCard preview={await previewImport(user.id, files.map((f, i) => ({ name: `${i}.csv`, text: f })))} />));
    expect(await card(HEAD)).toContain("Nothing to import: this file has no rows below the header.");
    expect(await card(HEAD, `${HEAD}\n,,,,,,\n`)).toContain("Nothing to import: these files have no rows below the header.");
  });

  it("PAGE-14: new wallets go into the group the confirmed preview named, whatever was selected since", async () => {
    const form = (groupId?: number | null) => {
      const fd = new FormData();
      fd.append("file", new File([`${HEAD}\n2026-01-02,expense,Till,EUR,1,Food,x`], "till.csv"));
      if (groupId) fd.set("groupId", String(groupId));
      return fd;
    };
    const [work, trip] = [await createWalletGroup(user.id, { name: "Work" }), await createWalletGroup(user.id, { name: "Trip" })];
    request.group = work;
    const preview = (await previewImportAction(form())).preview!;
    expect([preview.walletsToCreate[0].group, preview.targetGroupId]).toEqual(["Work", work.id]);

    // Another tab archives that group, or the id is not one: refused, and a new preview asked for.
    request.group = trip;
    await archiveWalletGroup(user.id, trip.id);
    for (const gone of [trip.id, work.id + 1000, null]) {
      expect((await runImportAction(form(gone))).error).toMatch(/nothing was imported\. Preview the import again/);
    }
    expect(await listWallets(user.id)).toEqual([]);

    // Another tab only selected another group.
    expect((await runImportAction(form(preview.targetGroupId))).result?.imported).toBe(true);
    expect((await listWallets(user.id)).map((w) => [w.name, w.groupId])).toEqual([["Till", work.id]]);
  });
});
