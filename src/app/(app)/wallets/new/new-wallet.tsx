import { WalletForm } from "@/components/wallets/wallet-form";
import { getGroupScope } from "@/lib/group-scope";
import { CURRENCIES, PINNED_CURRENCIES } from "@/lib/currencies";
import { createWalletAction } from "../actions";

const pinnedSet = new Set<string>(PINNED_CURRENCIES);

/** The "New wallet" form of `/wallets/new`: a save redirects to the new wallet. */
export async function NewWallet() {
  const { groups, selected } = await getGroupScope();
  // Built on the server so the option list never differs between server and browser Intl data.
  return (
    <WalletForm
      mode="create"
      action={createWalletAction}
      pinned={CURRENCIES.filter((c) => pinnedSet.has(c.code))}
      all={CURRENCIES}
      groups={groups.map(({ id, name }) => ({ id, name }))}
      defaults={selected ? { groupId: String(selected.id) } : undefined}
      cancelHref="/wallets"
      submitLabel="Create wallet"
      pendingLabel="Creating…"
    />
  );
}

export const NEW_WALLET_DESCRIPTION = "A bank account, card or cash pocket in one currency.";
