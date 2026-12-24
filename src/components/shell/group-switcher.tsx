"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { selectGroupAction } from "@/app/(app)/actions";
import { Select } from "@/components/ui";
import { useHydrated } from "@/components/ui/use-hydrated";
import { GroupDot } from "@/components/wallets/group-dot";
import { GROUP_COOKIE } from "@/lib/group-cookie";

export type GroupSwitcherProps = {
  /** The unarchived groups, by position (archived groups are never offered). */
  groups: { id: number; name: string; color?: string | null }[];
  /** The selected group's id, or null for "All groups". */
  selectedId: number | null;
  /** The group cookie the page was made with ("" without one). */
  cookie?: string;
};

/** The group cookie as the browser has it now ("" without one). */
function currentCookie(): string {
  const pair = document.cookie.split("; ").find((c) => c.startsWith(`${GROUP_COOKIE}=`));
  return pair ? pair.slice(GROUP_COOKIE.length + 1) : "";
}

/**
 * The group a change in the switcher asked for (`""` = All), until the page shows it. Module state, not component
 * state: it has to outlive the select, which is remounted with the new selection. Only for focus.
 */
let pendingChange: string | null = null;

/** Called when the select changes (keyboard or mouse), just before the form is submitted. Exported for tests. */
export function noteSwitcherChange(value: string): void {
  pendingChange = value;
}

/**
 * After the selection shown changed: put focus back on the (remounted) select when the change came from it and focus
 * fell to the document, so the next Tab does not start over at the logo. A one-shot; an ordinary page load or a group
 * change made elsewhere never takes focus, and neither does a change after the user has moved on to another control.
 * Exported for tests.
 */
export function focusSwitcherAfterChange(
  select: { focus(): void } | null,
  doc: { activeElement: unknown; body: unknown },
  selected: string,
): boolean {
  const asked = pendingChange;
  pendingChange = null;
  if (asked === null || asked !== selected || !select) return false;
  if (doc.activeElement !== null && doc.activeElement !== doc.body) return false;
  select.focus();
  return true;
}

/**
 * The top bar's wallet-group switcher: "All groups" plus each group. A plain form posting to `selectGroupAction`, so
 * it works without JavaScript (a visible "Go" button); with JavaScript the select submits on change and the button
 * is not rendered. Renders nothing for fewer than two groups. The current path and query go along as `returnTo`.
 * The selected group's colour shows as a dot in front of the select (an <option> cannot hold one).
 *
 * The choice is one cookie for every tab, and a navigation does not render this layout again: without a word from the
 * tab that changed it, another one would go on naming the old group over pages of the new one. So a switcher tells the
 * other tabs what it shows, when it opens and when that changes, and one that shows something else refreshes its page.
 * So does one whose cookie has changed while its page was loading, when it could not listen yet.
 */
export function GroupSwitcher({ groups, selectedId, cookie = "" }: GroupSwitcherProps) {
  const pathname = usePathname();
  // A new group starts on page 1, and a `wallet` filter would override the group (it wins), so neither is kept.
  const params = new URLSearchParams(useSearchParams().toString());
  params.delete("page");
  params.delete("wallet");
  const search = params.toString();
  const formRef = useRef<HTMLFormElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const selectedValue = selectedId === null ? "" : String(selectedId);
  // The select is keyed on the selection (below), so a change remounts it and focus falls to <body>: give it back.
  useEffect(() => {
    focusSwitcherAfterChange(selectRef.current, document, selectedValue);
  }, [selectedValue]);
  const router = useRouter();
  /** What another tab has said since this page last showed a new selection. */
  const heard = useRef<string | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(GROUP_COOKIE);
    channel.onmessage = ({ data }: MessageEvent<string>) => {
      // The refresh for an earlier word may still be on its way, and bring what was selected then.
      const behind = heard.current !== null && heard.current !== selectedValue;
      heard.current = data;
      if (data === selectedValue && !behind) return;
      if (document.activeElement === selectRef.current) noteSwitcherChange(data);
      router.refresh();
    };
    // Behind the cookie: this page is out of date, and has nothing to tell the others.
    if (currentCookie() !== cookie) router.refresh();
    // A tab that has only followed says nothing: one change is one refresh in each other tab, never a round of them.
    else if (heard.current !== selectedValue) channel.postMessage(selectedValue);
    heard.current = null;
    return () => channel.close();
  }, [selectedValue, cookie, router]);
  const hydrated = useHydrated();
  if (groups.length < 2) return null;
  const selected = selectedId === null ? null : groups.find((g) => g.id === selectedId);

  return (
    // No autocomplete: after Back to a page that is loaded again the browser would put the old choice into the select, over
    // figures of the group chosen since.
    <form ref={formRef} action={selectGroupAction} autoComplete="off" className="flex shrink-0 items-center gap-2">
      <input type="hidden" name="returnTo" value={search ? `${pathname}?${search}` : pathname} />
      <label htmlFor="group-switcher" className="sr-only">
        Group
      </label>
      <GroupDot color={selected?.color} />
      <Select
        id="group-switcher"
        name="groupId"
        // Uncontrolled and keyed on the selection: the page behind re-renders with the new cookie.
        key={selectedId ?? "all"}
        ref={selectRef}
        defaultValue={selectedValue}
        onChange={(e) => {
          noteSwitcherChange(e.currentTarget.value);
          formRef.current?.requestSubmit();
        }}
        className="h-10! max-w-44 rounded-full! pl-3.5 text-[13px]! font-semibold pointer-coarse:text-base!"
      >
        <option value="">All groups</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </Select>
      {/* Without JavaScript only: once hydrated the select submits on change, and a hidden button would still take a
          Tab stop with no visible focus. */}
      {!hydrated && (
        <button
          type="submit"
          className="h-10 rounded-full border border-border px-3 text-[13px] font-semibold text-foreground hover:bg-surface-muted"
        >
          Go
        </button>
      )}
    </form>
  );
}
