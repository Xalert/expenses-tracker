// Client-safe: row ids as they arrive in URLs and forms.

/** Largest id a Postgres `integer` column can hold; a query with anything above fails instead of matching nothing. */
export const MAX_ID = 2147483647;

/**
 * A positive integer id written in decimal ("1" … "2147483647": no sign, no leading zero), else null. What every
 * URL / form parser uses, so a value the database cannot hold is dropped like any other invalid one.
 */
export function parseIdText(value: string | null | undefined): number | null {
  if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const id = Number(value);
  return id <= MAX_ID ? id : null;
}
