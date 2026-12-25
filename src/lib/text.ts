// Client-safe: text as the database can hold it.

/**
 * `text` as Postgres stores it: without NUL characters, which it refuses in any text, and with half of a surrogate pair
 * (half an emoji, which a JSON escape can write) as the replacement character the driver sends for it. Every name, note
 * and tag goes through this before it is checked or compared, so what is looked up is what was stored.
 */
export function storableText(text: string): string {
  return text.replaceAll("\u0000", "").replace(/\p{Surrogate}/gu, "\ufffd");
}
