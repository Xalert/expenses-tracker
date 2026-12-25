// Pure keyboard-shortcut rules (client-safe; tested in tests/shell.test.ts).

/** The parts of a keydown event the shortcut rules read; a real KeyboardEvent fits. */
export type ShortcutEvent = {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
};

type ElementLike = {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
};

/** Where typing is text entry, or where a dialog owns the keyboard: shortcuts stay off there. */
const MODAL = '[role="dialog"][aria-modal="true"]';
const BLOCKING_ANCESTOR = `input, textarea, select, [contenteditable]:not([contenteditable="false"]), ${MODAL}`;

/**
 * True when a keydown should open the Add dialog: "n" or "N" (Shift is allowed, so Caps Lock works), no Ctrl /
 * Alt / Meta (browser and OS shortcuts keep working), not auto-repeat or IME composition, not already handled, and
 * not typed into an input, textarea, select or contenteditable, nor inside an open modal dialog.
 */
export function isNewEntryShortcut(e: ShortcutEvent): boolean {
  return plainKey(e, (k) => k === "n" || k === "N");
}

/**
 * "[" = the previous month, "]" = the next one, "t" / "T" = back to this month. Same guards as N, but what a layout needs
 * to write the brackets is no modifier: Shift, or AltGr (which Windows reports as Ctrl+Alt) and a Mac's Option on a
 * German, French, Spanish or Italian keyboard.
 */
export function monthStepShortcut(e: ShortcutEvent): "prev" | "next" | "current" | null {
  if (plainKey(e, (k) => k === "t" || k === "T")) return "current";
  if (!plainKey(e, (k) => k === "[" || k === "]", e.altKey)) return null;
  return e.key === "[" ? "prev" : "next";
}

function plainKey(e: ShortcutEvent, matches: (key: string) => boolean, altWritesIt = false): boolean {
  if (!matches(e.key)) return false;
  if ((!altWritesIt && (e.altKey || e.ctrlKey)) || e.metaKey || e.repeat || e.isComposing || e.defaultPrevented) return false;
  const target = e.target as ElementLike | null;
  if (!target) return true;
  if (target.isContentEditable) return false;
  const tag = target.tagName?.toUpperCase();
  // A checkbox takes no typing (the selection mode of /transactions keeps the shortcuts while a row box has focus);
  // inside a modal dialog it still blocks.
  if (tag === "INPUT" && target.type?.toLowerCase() === "checkbox") {
    return !(typeof target.closest === "function" && target.closest(MODAL));
  }
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return false;
  if (typeof target.closest === "function" && target.closest(BLOCKING_ANCESTOR)) return false;
  return true;
}
