"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/cn";
import { isComposing } from "@/lib/ime";

/** Keeps the panel this far from the viewport edges when it would otherwise stick out. */
const VIEWPORT_GUTTER = 8;
/** The gap between the anchor and the panel (`mt-2` / `mb-2`). */
const PANEL_GAP = 8;

export type PopoverPlacement = "below" | "above";

/**
 * Whether the panel opens under its anchor (the default) or above it: above only when it does not fit below and
 * there is more room above. `anchor` is the anchor's top / bottom and `bounds` the visible band's top / bottom (the
 * viewport, narrowed by any ancestor that clips overflow), all in viewport pixels.
 */
export function choosePlacement({
  anchor,
  bounds,
  panelHeight,
  gap = PANEL_GAP,
  gutter = VIEWPORT_GUTTER,
}: {
  anchor: { top: number; bottom: number };
  bounds: { top: number; bottom: number };
  panelHeight: number;
  gap?: number;
  gutter?: number;
}): PopoverPlacement {
  const below = bounds.bottom - gutter - (anchor.bottom + gap);
  const above = anchor.top - gap - (bounds.top + gutter);
  return panelHeight > below && above > below ? "above" : "below";
}

/** The part of the viewport in which something at `el` can be seen: cut down by every ancestor that clips its overflow. */
function visibleBounds(el: HTMLElement): { top: number; bottom: number; left: number; right: number } {
  let top = 0;
  let bottom = window.innerHeight;
  let left = 0;
  let right = document.documentElement.clientWidth;
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    if (getComputedStyle(node).overflowY === "visible") continue;
    const rect = node.getBoundingClientRect();
    top = Math.max(top, rect.top);
    bottom = Math.min(bottom, rect.bottom);
    left = Math.max(left, rect.left);
    right = Math.min(right, rect.right);
  }
  return { top, bottom, left, right };
}

export type PopoverProps = {
  open: boolean;
  /** Called on Escape, on a pointer-down outside `anchor`, and when focus moves outside `anchor`. */
  onClose: () => void;
  /**
   * The positioned (`relative`) wrapper around the trigger; the panel renders inside it, under (or above) the
   * trigger, and anything inside it does not count as "outside".
   */
  anchor: RefObject<HTMLElement | null>;
  /** Focus goes back here when the popover closes from inside (Escape, a choice made in the panel). */
  trigger: RefObject<HTMLElement | null>;
  /**
   * Left-aligned (`start`) or right-aligned (`end`) with the trigger; nudged back inside the viewport and the dialog.
   * The panel opens under the trigger, or above it when it does not fit below and there is more room above.
   */
  align?: "start" | "end";
  id?: string;
  role?: "dialog" | "listbox" | "menu";
  "aria-label"?: string;
  /** For a `listbox` whose options toggle (several can be selected). */
  "aria-multiselectable"?: boolean;
  className?: string;
  children: ReactNode;
};

/**
 * A small anchored popover: no portal, absolutely positioned under its anchor, or above it when there is no room
 * below (measured on open and again on resize, on scroll and when the panel's size changes). Above, a panel higher than
 * the room there is cut to it and scrolls. Renders nothing when closed. Non-modal: Tab can leave it (which closes it),
 * and it does not trap focus.
 */
export function Popover(props: PopoverProps) {
  const { open, trigger } = props;
  // False when the popover closed because the user clicked or tabbed somewhere else: focus stays where they put it.
  const restoreFocus = useRef(true);
  const wasOpen = useRef(false);

  // Runs after the panel has been removed, so focus that was inside it has already dropped to <body>. Kept out of
  // the panel's own effect cleanup so StrictMode's mount → unmount → mount check does not steal focus.
  useEffect(() => {
    if (open) {
      restoreFocus.current = true;
    } else if (wasOpen.current && restoreFocus.current) {
      const active = document.activeElement;
      if (!active || active === document.body) trigger.current?.focus();
    }
    wasOpen.current = open;
  }, [open, trigger]);

  if (!open) return null;
  return (
    <PopoverPanel
      {...props}
      onDismiss={(restore) => {
        restoreFocus.current = restore;
        props.onClose();
      }}
    />
  );
}

function PopoverPanel({
  onDismiss,
  anchor,
  align = "start",
  id,
  role,
  className,
  children,
  "aria-label": ariaLabel,
  "aria-multiselectable": multiselectable,
}: PopoverProps & { onDismiss: (restoreFocus: boolean) => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onDismissRef = useRef(onDismiss);
  const [placement, setPlacement] = useState<PopoverPlacement>("below");

  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    const inside = (target: EventTarget | null) => target instanceof Node && Boolean(anchor.current?.contains(target));

    function onKeyDown(e: KeyboardEvent) {
      // A panel can claim Escape for itself (the date picker's month view steps back) by preventing its default.
      if (e.key !== "Escape" || e.defaultPrevented || isComposing(e)) return;
      e.preventDefault();
      onDismissRef.current(true);
    }
    function onOutside(e: Event) {
      if (inside(e.target)) return;
      // Focus landing on a container of the popover (e.g. the Dialog's panel) is not leaving it: WebKit moves focus
      // there when the focused element inside is removed (a day cell replaced by the next month's), and that must not
      // close the picker. A click there still does (pointerdown).
      if (e.type === "focusin" && e.target instanceof Node && anchor.current && e.target.contains(anchor.current)) return;
      onDismissRef.current(false);
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
    };
  }, [anchor]);

  // Keep the panel inside the viewport (no horizontal page scroll at phone widths) and inside whatever clips it (the
  // dialog cut the arrow to the next month off its calendar) by shifting it sideways, and open it upwards when it does
  // not fit below. Measured before paint on open, then again on resize, scroll (any container: the dialog's body moves
  // the anchor too) and when the panel's own size changes (the month view).
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const panel = el;
    const side = align === "end" ? "right" : "left";
    function place() {
      // Measure the unshifted panel at its full height: StrictMode runs this twice in development, and measuring an
      // already shifted panel found a sub-pixel overflow and overwrote the shift with 0.
      const { scrollTop } = panel;
      panel.style[side] = "";
      panel.style.maxHeight = "";
      const rect = panel.getBoundingClientRect();
      const box = anchor.current?.getBoundingClientRect();
      if (!anchor.current || !box) return;
      const bounds = visibleBounds(anchor.current);
      let dx = 0;
      if (rect.right > bounds.right - VIEWPORT_GUTTER) dx = bounds.right - VIEWPORT_GUTTER - rect.right;
      if (rect.left + dx < bounds.left + VIEWPORT_GUTTER) dx = bounds.left + VIEWPORT_GUTTER - rect.left;
      // By its position, not by a transform: Chrome on a phone goes on counting the panel where the transform took it
      // from, so the page was wider than the screen and could be dragged aside.
      if (dx !== 0) panel.style[side] = `${Math.round(side === "right" ? -dx : dx)}px`;

      const next = choosePlacement({ anchor: box, bounds, panelHeight: rect.height });
      // Above, the part that does not fit is out of reach: nothing scrolls back beyond its start (the calendar in the
      // Add dialog lost its month switch). The panel scrolls itself then. Below, the page or the dialog can scroll on.
      const room = box.top - PANEL_GAP - (bounds.top + VIEWPORT_GUTTER);
      const cut = next === "above" && rect.height > room;
      panel.style.maxHeight = cut ? `${room}px` : "";
      panel.style.overflowY = cut ? "auto" : "";
      panel.scrollTop = scrollTop;
      setPlacement(next);
    }
    place();

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    // Not on the panel's own scrolling, which moves nothing (and `place` puts it back where it was, one more scroll).
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !panel.contains(e.target)) schedule();
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", onScroll, true);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(panel);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", onScroll, true);
      observer?.disconnect();
    };
  }, [anchor, align]);

  return (
    <div
      ref={panelRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      aria-multiselectable={multiselectable || undefined}
      data-placement={placement}
      className={cn(
        "absolute z-30 rounded-2xl border border-border bg-surface p-3 text-foreground",
        "shadow-lg shadow-black/10 dark:shadow-black/50",
        placement === "above" ? "bottom-full mb-2" : "top-full mt-2",
        align === "end" ? "right-0" : "left-0",
        className,
      )}
    >
      {children}
    </div>
  );
}
