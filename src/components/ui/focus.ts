/** Nothing has the focus: a button that is disabled while its action runs loses it to `<body>`. */
export function nothingFocused(): boolean {
  const at = document.activeElement;
  return !at || at === document.body;
}

/**
 * Whether an answer from the server may place the focus: it is still inside `area`, or on nothing in particular (the page,
 * the dialog around `area`). Otherwise the user has gone on to something else (another row, the search, a dialog), and what
 * they type next belongs there.
 */
export function focusIsFree(area: Element | null | undefined): boolean {
  const at = document.activeElement;
  return nothingFocused() || Boolean(area && at && (area.contains(at) || at.contains(area)));
}
