/**
 * True for a key press that belongs to an input method (Japanese, Chinese, Korean, …): Enter then takes the suggested
 * text and Escape drops it, and neither is meant for the form or the dialog around the field. Safari sends the last one
 * after the composition has ended, with the key code 229 only. A React event passes its `nativeEvent`.
 */
export function isComposing(e: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return e.isComposing || e.keyCode === 229;
}
