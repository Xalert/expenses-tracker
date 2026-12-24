"use client";

import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  archiveGroupAction,
  createGroupAction,
  deleteGroupAction,
  moveGroupAction,
  moveWalletsToGroupAction,
  renameGroupAction,
} from "@/app/(app)/wallets/actions";
import { Button, FieldError, FormError, Input, Label, SubmitButton } from "@/components/ui";
import { ColorChoice } from "@/components/ui/color-choice";
import { ExpandableList, ExpandableRow, useExpandableRow } from "@/components/ui/expandable-row";
import { focusIsFree } from "@/components/ui/focus";
import { useActionDone } from "@/components/ui/use-action-done";
import { useFocusInvalid } from "@/components/ui/use-focus-invalid";
import { useNameField } from "@/components/ui/use-name-field";
import { cn } from "@/lib/cn";
import { initialFormState, type FormState } from "@/lib/form";
import { ActionButton } from "./action-button";
import { GroupDot } from "./group-dot";

export const MAX_GROUP_NAME = 40;

export type GroupRowData = { id: number; name: string; walletCount: number; color?: string | null };

/** A wallet the Groups card can move: every wallet of the account, archived ones and archived groups' included. */
export type MovableWallet = {
  id: number;
  name: string;
  currency: string;
  groupId: number;
  groupName: string;
  archived: boolean;
};

const walletsLabel = (n: number) => (n === 1 ? "1 wallet" : `${n} wallets`);

/** What a refusal is about when it has to be said outside the group's form. */
const nameOf = (group: { name: string }) => `The group “${group.name}”`;

/** Shows a message in the Groups card's status line. */
const GroupStatus = createContext<((message: string) => void) | null>(null);

/**
 * The "Groups" card of the Wallets page: the unarchived groups in their order, each with its colour dot, wallet count
 * and Move up / Move down buttons (plain forms, so they work without JavaScript). A row opens in place to rename it,
 * change its colour, archive it or delete it; the dashed "New group" form adds one at the end. Archived groups are not
 * here: the page lists them under "Archived groups". A group can only be archived or deleted while another unarchived
 * one exists, and deleted only while it is empty. `wallets` (every wallet of the account, by group order then name)
 * feed the "Move wallets here" list of an opened row and the "Move wallets into it" list of the new-group form.
 * `children` (the "Archived groups" section) follow the card and share its status line: an unarchived or deleted
 * group's own row is gone when there is something to say.
 */
export function GroupsCard({
  groups,
  wallets = [],
  openGroupId,
  children,
}: {
  groups: GroupRowData[];
  wallets?: MovableWallet[];
  /** The row to render opened (tests). */
  openGroupId?: number;
  children?: ReactNode;
}) {
  const [status, setStatus] = useState("");
  const last = groups.length - 1;
  const card = (
    <section aria-labelledby="groups-heading" className="min-w-0 rounded-[20px] border border-border bg-surface">
      <div className="px-4 pt-4 pb-3 sm:px-[18px]">
        <h2 id="groups-heading" className="text-base font-bold text-foreground">
          Groups{" "}
          <span className="font-semibold text-muted-foreground">
            · {groups.length} {groups.length === 1 ? "group" : "groups"}
          </span>
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Keep wallets apart, for example personal and business. With two or more groups, a switcher appears in the top
          bar.
        </p>
        <p role="status" className="mt-1 text-sm text-income empty:hidden">
          {status}
        </p>
      </div>
      <ExpandableList defaultOpenId={openGroupId === undefined ? null : String(openGroupId)}>
        <ul className="divide-y divide-surface-muted border-t border-surface-muted">
          {groups.map((g, i) => (
            <ExpandableRow
              key={g.id}
              id={String(g.id)}
              className="relative"
              buttonClassName={cn("min-h-11 py-3 pl-4 text-sm sm:pl-[18px]", groups.length > 1 ? "pr-28" : "pr-4 sm:pr-[18px]")}
              summary={
                <>
                  <GroupDot color={g.color} />
                  <span className="min-w-0 flex-1 truncate font-bold text-foreground">{g.name}</span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">{walletsLabel(g.walletCount)}</span>
                </>
              }
              after={groups.length > 1 ? <MoveButtons group={g} first={i === 0} last={i === last} /> : undefined}
              panelLabel={`Edit ${g.name}`}
              panel={
                <GroupPanel
                  group={g}
                  canDelete={g.walletCount === 0 && groups.length > 1}
                  canArchive={groups.length > 1}
                  movable={wallets.filter((w) => w.groupId !== g.id)}
                  onDone={setStatus}
                />
              }
            />
          ))}
        </ul>
      </ExpandableList>
      <AddGroupForm wallets={wallets} onAdded={setStatus} />
    </section>
  );
  return (
    <GroupStatus.Provider value={setStatus}>
      {card}
      {children}
    </GroupStatus.Provider>
  );
}

/** An `ActionButton` of the "Archived groups" section whose outcome is said in the Groups card's status line. */
export function ArchivedGroupButton(props: Omit<ComponentProps<typeof ActionButton>, "onDone">) {
  const say = useContext(GroupStatus);
  return <ActionButton {...props} onDone={({ message }) => say?.(message ?? "")} />;
}

function ArrowIcon({ dir }: { dir: "up" | "down" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-4">
      <path d={dir === "up" ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"} />
    </svg>
  );
}

/** Two tiny forms beside the row's button (outside it): one place up / down. Disabled at the ends. */
function MoveButtons({ group, first, last }: { group: GroupRowData; first: boolean; last: boolean }) {
  const button =
    "grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground " +
    "focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="absolute top-1 right-3 flex gap-1 sm:right-[14px]">
      <form action={moveGroupAction.bind(null, group.id, "up")}>
        <button type="submit" disabled={first} aria-label={`Move ${group.name} up`} title="Move up" className={button}>
          <ArrowIcon dir="up" />
        </button>
      </form>
      <form action={moveGroupAction.bind(null, group.id, "down")}>
        <button type="submit" disabled={last} aria-label={`Move ${group.name} down`} title="Move down" className={button}>
          <ArrowIcon dir="down" />
        </button>
      </form>
    </div>
  );
}

function GroupPanel({
  group,
  canDelete,
  canArchive,
  movable,
  onDone,
}: {
  group: GroupRowData;
  canDelete: boolean;
  canArchive: boolean;
  /** The wallets not in this group (none: no "Move wallets here" section). */
  movable: MovableWallet[];
  onDone: (message: string) => void;
}) {
  const row = useExpandableRow();
  // After an archive too: the focus goes to the row's button, and from there to the next row when this one leaves the list.
  const saved = ({ message }: FormState, open: boolean) => {
    row.saved(undefined, open);
    onDone(message ?? "");
  };
  return (
    <div className="px-4 pt-1 pb-4 sm:px-[18px]">
      <RenameForm group={group} onCancel={() => row.close()} onRenamed={saved} />
      {movable.length > 0 && (
        <MoveWalletsForm
          group={group}
          wallets={movable}
          onMoved={saved}
        />
      )}
      <div className="mt-4 space-y-3 border-t border-border pt-3">
        {canArchive ? (
          <div className="space-y-1.5">
            <p className="text-sm text-muted-foreground">
              An archived group leaves the switcher and the group pickers, and its wallets are hidden like archived
              wallets. Their entries stay; you can unarchive it from the list below the wallets.
            </p>
            <ActionButton
              action={archiveGroupAction.bind(null, group.id)}
              label={`Archive ${group.name}`}
              pendingLabel="Archiving…"
              buttonClassName="max-w-full"
              confirmMessage={`Archive the group “${group.name}”? Its wallets will be hidden until you unarchive it.`}
              about={[nameOf(group), "archived"]}
              onDone={saved}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            This is your only group that is not archived, so it can&apos;t be archived or deleted. Add another group first.
          </p>
        )}
        {canDelete ? (
          <DeleteForm
            group={group}
            onDeleted={({ message }) => {
              row.close({ restoreFocus: false });
              onDone(message ?? "");
            }}
          />
        ) : (
          canArchive && (
            <p className="text-sm wrap-anywhere text-muted-foreground">
              “{group.name}” has {walletsLabel(group.walletCount)}. Move or delete them first to delete the group.
            </p>
          )
        )}
      </div>
    </div>
  );
}

/**
 * Rename / recolour an archived group in place (the "Archived groups" section of the Wallets page), without
 * unarchiving it: an "Edit" toggle, then — on a line of its own in the row (`basis-full`) — the same form as the
 * Groups card's. Focus goes into the name on open and back to the toggle on Cancel or Save; a save is announced.
 * Rendered as siblings (a fragment) so the toggle sits in the row's flex line next to Unarchive.
 */
export function ArchivedGroupEditor({ group }: { group: GroupRowData }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = `archived-group-${group.id}-edit`;
  const close = () => {
    setOpen(false);
    if (focusIsFree(panel.current)) toggle.current?.focus();
  };
  return (
    <>
      <Button
        ref={toggle}
        variant="secondary"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Rename or recolour ${group.name}`}
        onClick={() => {
          setStatus("");
          setOpen((o) => !o);
        }}
        className="max-sm:h-11!"
      >
        Edit
      </Button>
      <p role="status" className="basis-full text-sm text-income empty:hidden">
        {status}
      </p>
      {open && (
        <div ref={panel} id={panelId} className="basis-full pt-1">
          <RenameForm
            group={group}
            onCancel={close}
            onRenamed={({ message }, stillOpen) => {
              if (stillOpen) close();
              setStatus(message ?? "");
            }}
          />
        </div>
      )}
    </>
  );
}

function RenameForm({
  group,
  onCancel,
  onRenamed,
}: {
  group: GroupRowData;
  onCancel: () => void;
  /** `open` is false when the form has been closed since. */
  onRenamed: (result: FormState, open: boolean) => void;
}) {
  const [state, formAction] = useActionDone(renameGroupAction.bind(null, group.id), [nameOf(group), "changed"], onRenamed);
  const inputRef = useNameField(state, group.name);
  const id = `rename-group-${group.id}`;
  const error = state.fieldErrors?.name;

  return (
    <form action={formAction} onReset={(e) => e.preventDefault()} noValidate className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={id}>Name of “{group.name}”</Label>
        <Input
          ref={inputRef}
          id={id}
          name="name"
          required
          maxLength={MAX_GROUP_NAME}
          autoComplete="off"
          defaultValue={state.values?.name ?? group.name}
          error={error}
          className="w-full not-aria-[invalid=true]:border-accent"
        />
        <FieldError id={id}>{error}</FieldError>
      </div>
      <ColorChoice
        // Remounted per result, and when a save that was still on its way has changed the colour.
        key={state.values?.color ?? group.color ?? ""}
        idPrefix={`${id}-color`}
        defaultValue={state.values?.color ?? group.color}
      />
      <FieldError id={`${id}-color`}>{state.fieldErrors?.color}</FieldError>
      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <FormError message={state.message ?? state.fieldErrors?.groupId} />
    </form>
  );
}

function DeleteForm({ group, onDeleted }: { group: GroupRowData; onDeleted: (result: FormState) => void }) {
  const [state, formAction] = useActionDone(deleteGroupAction.bind(null, group.id), [nameOf(group), "deleted"], onDeleted);
  const error = state.fieldErrors?.groupId ?? state.message;
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm(`Delete the group “${group.name}”? It has no wallets.`)) e.preventDefault();
      }}
      className="space-y-2"
    >
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SubmitButton variant="ghost" className="-ml-3 max-w-full min-w-0 text-danger! hover:bg-danger-soft!" pendingLabel="Deleting…">
        <span className="truncate">Delete {group.name}</span>
      </SubmitButton>
    </form>
  );
}

/** The ticked ids a failed post echoed back (`values.walletIds`, comma-separated). */
function echoedIds(state: FormState): Set<number> {
  return new Set((state.ok ? "" : (state.values?.walletIds ?? "")).split(",").filter(Boolean).map(Number));
}

/**
 * A list of wallet checkboxes (`name="walletIds"`), each labelled with the wallet's name and, muted, its currency,
 * group and "archived" when it is. Shared by "Move wallets here" and the new-group form. Long names truncate.
 */
export function WalletChecklist({
  wallets,
  idPrefix,
  checked,
  error,
  label,
}: {
  wallets: MovableWallet[];
  idPrefix: string;
  /** Ticked when rendered (a failed post's ticks, echoed back). */
  checked: Set<number>;
  error?: string;
  /** The accessible name of the list (the visible heading or summary). */
  label: string;
}) {
  return (
    <div className="space-y-1.5">
      <ul
        aria-label={label}
        aria-describedby={error ? `${idPrefix}-error` : undefined}
        className="max-h-72 overflow-y-auto rounded-xl border border-border bg-surface"
      >
        {wallets.map((w) => (
          <li key={w.id} className="border-b border-surface-muted last:border-b-0">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm sm:min-h-10">
              <input
                type="checkbox"
                name="walletIds"
                value={w.id}
                defaultChecked={checked.has(w.id)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${idPrefix}-error` : undefined}
                className="size-5 shrink-0 cursor-pointer accent-[var(--accent)]"
              />
              <span className="min-w-0 truncate font-medium text-foreground">{w.name}</span>
              <span className="ml-auto max-w-[55%] shrink-0 truncate text-[13px] text-muted-foreground">
                {w.currency} · {w.groupName}
                {w.archived && " · archived"}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <FieldError id={idPrefix}>{error}</FieldError>
    </div>
  );
}

/**
 * "Move wallets here" in an opened group row: tick wallets of other groups, then Move here. A success closes the row
 * and is announced in the card's status line. (The row only opens with JavaScript, like the rename form.)
 */
function MoveWalletsForm({
  group,
  wallets,
  onMoved,
}: {
  group: GroupRowData;
  wallets: MovableWallet[];
  onMoved: (result: FormState, open: boolean) => void;
}) {
  const [state, formAction] = useActionDone(moveWalletsToGroupAction.bind(null, group.id), [nameOf(group), "changed"], onMoved);
  const id = `move-wallets-${group.id}`;
  const formRef = useFocusInvalid(state);

  return (
    <form ref={formRef} action={formAction} noValidate className="mt-4 space-y-3 border-t border-border pt-3">
      <h3 id={`${id}-heading`} className="text-sm font-bold text-foreground">
        Move wallets here
      </h3>
      <WalletChecklist
        wallets={wallets}
        idPrefix={id}
        checked={echoedIds(state)}
        error={state.fieldErrors?.walletIds ?? state.fieldErrors?.groupId}
        label={`Wallets to move to ${group.name}`}
      />
      <SubmitButton variant="secondary" pendingLabel="Moving…">
        Move here
      </SubmitButton>
      {state.message && !state.ok && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
    </form>
  );
}

/**
 * The dashed "New group" form: a name, a colour and, in a closed "Move wallets into it" disclosure, wallets to put in
 * the new group (only when the account has a wallet). The action is posted as it is, so the form also works before
 * JavaScript has loaded; a success resets it, ticks included, and is announced in the card's status line.
 */
function AddGroupForm({ wallets, onAdded }: { wallets: MovableWallet[]; onAdded: (message: string) => void }) {
  const [state, formAction] = useActionDone(createGroupAction, ["The new group", "added"]);
  const inputRef = useRef<HTMLInputElement>(null);
  const error = state.fieldErrors?.name;
  const added = useRef(onAdded);
  useEffect(() => {
    added.current = onAdded;
  });

  useEffect(() => {
    if (state === initialFormState) return;
    added.current(state.ok ? (state.message ?? "") : "");
    if (state.fieldErrors?.name && focusIsFree(inputRef.current?.form)) inputRef.current?.focus();
  }, [state]);

  const ticked = echoedIds(state);
  const walletsError = state.fieldErrors?.walletIds;

  return (
    <form action={formAction} noValidate className="space-y-3 border-t border-surface-muted px-4 py-3.5 sm:px-[18px]">
      <div className="space-y-1.5">
        <label htmlFor="new-group" className="sr-only">
          New group
        </label>
        <Input
          ref={inputRef}
          id="new-group"
          name="name"
          required
          maxLength={MAX_GROUP_NAME}
          autoComplete="off"
          placeholder="+ New group"
          defaultValue={state.values?.name}
          error={error}
          className="border-dashed"
        />
        <FieldError id="new-group">{error}</FieldError>
      </div>
      {wallets.length > 0 && (
        // Keyed on the result: a success closes it again; a failure with ticks or a wallets error keeps it open.
        <details
          key={state.ok ? `added-${state.message}` : "form"}
          open={ticked.size > 0 || Boolean(walletsError) || undefined}
          className="group/move"
        >
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9 [&::-webkit-details-marker]:hidden">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="size-4 text-muted-foreground transition-transform group-open/move:rotate-90"
            >
              <path d="m9 6 6 6-6 6" />
            </svg>
            Move wallets into it
          </summary>
          <div className="pt-2">
            <WalletChecklist
              wallets={wallets}
              idPrefix="new-group-wallets"
              checked={ticked}
              error={walletsError}
              label="Wallets to move into the new group"
            />
          </div>
        </details>
      )}
      {/* The colour of the new group, then Add: the button comes after both choices, on screen and in Tab order.
          After a success the form resets to None. */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <ColorChoice idPrefix="new-group-color" defaultValue={state.ok ? "" : state.values?.color} />
        <SubmitButton variant="secondary" pendingLabel="Adding…" className="shrink-0">
          Add
        </SubmitButton>
      </div>
      <FieldError id="new-group-color">{state.fieldErrors?.color}</FieldError>
      {state.message && !state.ok && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
    </form>
  );
}
