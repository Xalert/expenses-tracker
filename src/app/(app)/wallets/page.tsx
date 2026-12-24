import type { Metadata } from "next";
import { PlusIcon, WalletIcon } from "@/components/shell/icons";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ArchivedGroups } from "@/components/wallets/archived-groups";
import { GroupDot } from "@/components/wallets/group-dot";
import { GroupsCard, type MovableWallet } from "@/components/wallets/groups-card";
import { ArchivedWallets, WalletGroup, type WalletCardMonth } from "@/components/wallets/wallet-cards";
import { requireUser } from "@/lib/auth";
import { todayInZone } from "@/lib/dates";
import { getGroupScope } from "@/lib/group-scope";
import { getWalletMonth, listUserCurrencies } from "@/server/insights";
import type { WalletGroupView } from "@/server/wallet-groups";
import { listWallets, type WalletWithBalance } from "@/server/wallets";

export const metadata: Metadata = { title: "Wallets" };

export default async function WalletsPage() {
  const user = await requireUser();
  const { groups, archivedGroups, selected } = await getGroupScope();
  const groupId = selected?.id;
  const today = todayInZone(user.timeZone);
  // Balances today, as on the wallet page and the Overview: future-dated entries are only in the "projected" hint.
  const all = await listWallets(user.id, { includeArchived: true, groupId, balanceOn: today });
  // Wallets of an archived group are listed with their group under "Archived groups", not with the others.
  const inArchivedGroup = all.filter((w) => w.groupArchived);
  const shown = all.filter((w) => !w.groupArchived);
  const active = shown.filter((w) => w.archivedAt === null);
  const archived = shown.filter((w) => w.archivedAt !== null);
  const month = today.slice(0, 7);
  // The Groups card's "Move wallets" lists: every wallet of the account, whatever group the top bar selects, by
  // group order, then name.
  const movable: MovableWallet[] = (await listWallets(user.id, { includeArchived: true }))
    .sort(
      (a, b) =>
        a.groupPosition - b.groupPosition ||
        a.groupId - b.groupId ||
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
        a.id - b.id,
    )
    .map((w) => ({
      id: w.id,
      name: w.name,
      currency: w.currency,
      groupId: w.groupId,
      groupName: w.groupName,
      archived: w.archivedAt !== null,
    }));

  const months = new Map<number, WalletCardMonth>();
  for (const w of active) {
    const m = await getWalletMonth(user.id, w.id, month, { today });
    if (m) {
      months.set(w.id, {
        openingMinor: m.openingMinor,
        changeMinor: m.inMinor - m.outMinor,
        closings: m.days.map((d) => d.closingMinor),
      });
    }
  }

  const currencies = await listUserCurrencies(user.id, { groupId });
  // With All and two or more groups, the cards sit under one heading per group (the groups come by position).
  const byGroup = !selected && groups.length >= 2;

  const newButton = (
    <LinkButton href="/wallets/new">
      <PlusIcon className="size-4" />
      New wallet
    </LinkButton>
  );

  return (
    <>
      <PageHeader title="Wallets" description={
          selected
            ? `Accounts, cards and cash in ${selected.name}, each in its own currency.`
            : "Accounts, cards and cash, each in its own currency."
        } actions={newButton} />

      {all.length === 0 ? (
        <Card>
          <EmptyState
            icon={<WalletIcon className="size-8" />}
            title={selected ? `No wallets in ${selected.name} yet` : "No wallets yet"}
            description="Create a wallet for each account, card or cash pocket you want to track."
            action={newButton}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          {active.length === 0 ? (
            <Card>
              <p className="px-4 py-8 text-center text-sm wrap-anywhere text-muted-foreground sm:px-5">
                {archived.length === 0
                  ? // Hidden with their group: none of them is in the list below, the group is.
                    "Your wallets are all in archived groups. Unarchive a group below or create a new wallet."
                  : `${selected ? `Every wallet in ${selected.name} is` : "All your wallets are"} archived. Unarchive one below or create a new one.`}
              </p>
            </Card>
          ) : (
            <CurrencySections wallets={active} currencies={currencies} months={months} groups={byGroup ? groups : null} />
          )}

          {archived.length > 0 && <ArchivedWallets wallets={archived} />}
        </div>
      )}

      <div className="mt-8 flex flex-col gap-4">
        <GroupsCard
          groups={groups.map(({ id, name, walletCount, color }) => ({ id, name, walletCount, color }))}
          wallets={movable}
        >
          {!selected && <ArchivedGroups groups={archivedGroups} wallets={inArchivedGroup} />}
        </GroupsCard>
      </div>
    </>
  );
}

/** The active wallets by currency; with `groups` (All, two or more groups) one heading per group first. */
function CurrencySections({
  wallets,
  currencies,
  months,
  groups,
}: {
  wallets: WalletWithBalance[];
  currencies: string[];
  months: Map<number, WalletCardMonth>;
  groups: WalletGroupView[] | null;
}) {
  if (!groups) {
    return currencies.map((currency) => (
      <WalletGroup
        key={currency}
        currency={currency}
        wallets={wallets.filter((w) => w.currency === currency)}
        months={months}
      />
    ));
  }
  return groups.map((g) => {
    const own = wallets.filter((w) => w.groupId === g.id);
    return (
      <section key={g.id} aria-labelledby={`wallets-group-${g.id}`} className="flex flex-col gap-5">
        <h2
          id={`wallets-group-${g.id}`}
          className="flex min-w-0 items-center gap-2 border-b border-border px-1 pb-2 text-lg font-extrabold tracking-tight text-foreground"
        >
          <GroupDot color={g.color} />
          {/* A heading: a long unbroken name wraps rather than widening the page (DECISIONS, audit sweep). */}
          <span className="min-w-0 wrap-anywhere">{g.name}</span>
        </h2>
        {own.length === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">No active wallets in this group.</p>
        ) : (
          currencies
            .filter((c) => own.some((w) => w.currency === c))
            .map((currency) => (
              <WalletGroup
                key={currency}
                as="h3"
                idPrefix={`g${g.id}-`}
                currency={currency}
                wallets={own.filter((w) => w.currency === currency)}
                months={months}
              />
            ))
        )}
      </section>
    );
  });
}
