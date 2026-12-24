"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { destroySession, requireUser } from "@/lib/auth";
import { GROUP_COOKIE, parseGroupCookie } from "@/lib/group-scope";
import { safeReturnTo } from "@/lib/return-to";
import { getWalletGroup } from "@/server/wallet-groups";

export async function signOutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}

const ONE_YEAR_S = 60 * 60 * 24 * 365;

/**
 * Select the wallet group the app looks at (`groupId` = one of the user's unarchived groups; empty or anything else,
 * an archived group included, = All), then go back to `returnTo`. The choice lives in the cookie `GROUP_COOKIE`.
 */
export async function selectGroupAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const raw = formData.get("groupId");
  const id = parseGroupCookie(typeof raw === "string" ? raw : undefined);
  const found = id === null ? null : await getWalletGroup(user.id, id);
  const group = found && found.archivedAt === null ? found : null;

  const store = await cookies();
  if (group) {
    // Never `Secure`: it is no secret, and a browser that holds a `Secure` one ignores what is chosen over plain HTTP.
    // Nor `httpOnly`: the switcher compares it with what its page was made with.
    store.set(GROUP_COOKIE, String(group.id), {
      httpOnly: false,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: ONE_YEAR_S,
    });
  } else {
    store.delete(GROUP_COOKIE);
  }
  revalidatePath("/", "layout");
  redirect(safeReturnTo(formData.get("returnTo"), "/"));
}
