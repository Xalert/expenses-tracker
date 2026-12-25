import "server-only";
import { isValidDate } from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { MAX_ID } from "@/lib/ids";
import { MAX_AMOUNT_MINOR } from "@/lib/money";
import { storableText } from "@/lib/text";

// Internal helpers shared by the services. Not part of the public service API.

export const MAX_NOTE_LENGTH = 500;
export const MAX_NAME_LENGTH = 60;

export { MAX_ID };

/** True for an id a Postgres `integer` column can hold (queries with anything else would error, not match nothing). */
export function isPgId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= MAX_ID;
}

export function assertId(value: unknown, field: string, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > MAX_ID) {
    throw new ServiceError("VALIDATION", `Choose a ${label}.`, field);
  }
  return value;
}

/** A positive amount in minor units, at most `MAX_AMOUNT_MINOR`; VALIDATION on `field` otherwise. */
export function assertPositiveAmount(value: unknown, field = "amount"): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new ServiceError("VALIDATION", "Enter an amount greater than zero.", field);
  }
  if (value > MAX_AMOUNT_MINOR) throw new ServiceError("VALIDATION", "That amount is too large.", field);
  return value;
}

export function assertDate(value: unknown, field = "date"): string {
  if (!isValidDate(value)) throw new ServiceError("VALIDATION", "Enter a valid date.", field);
  return value;
}

export function normalizeNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ServiceError("VALIDATION", "Invalid note.", "note");
  const note = storableText(value).trim();
  if (note.length > MAX_NOTE_LENGTH) {
    throw new ServiceError("VALIDATION", `Keep the note to ${MAX_NOTE_LENGTH} characters or fewer.`, "note");
  }
  return note || null;
}

export function normalizeName(value: unknown, field = "name", maxLength = MAX_NAME_LENGTH): string {
  const name = typeof value === "string" ? storableText(value).trim().replace(/\s+/g, " ") : "";
  if (!name) throw new ServiceError("VALIDATION", "Enter a name.", field);
  if (name.length > maxLength) {
    throw new ServiceError("VALIDATION", `Keep the name to ${maxLength} characters or fewer.`, field);
  }
  return name;
}

/** The Postgres error (SQLSTATE `code`, `constraint`) behind `err`, raw or wrapped by Drizzle (`cause`) or null. */
export function pgError(err: unknown, code: string): { code: string; constraint?: string } | null {
  for (let e: unknown = err, depth = 0; e && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: string }).code === code) return e as { code: string; constraint?: string };
  }
  return null;
}

/** True for a Postgres unique violation (SQLSTATE 23505), raw or wrapped by Drizzle (`cause`). */
export function isUniqueViolation(err: unknown): boolean {
  return pgError(err, "23505") !== null;
}
