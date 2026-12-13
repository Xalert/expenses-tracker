// Client-safe constants shared by forms and services.
export const MIN_PASSWORD_LENGTH = 8;
/** The longest password accepted anywhere (sign-in, register, /account): a bound on what reaches the hash. */
export const MAX_PASSWORD_LENGTH = 1024;

/**
 * The largest Server Action or form post accepted outside /data (Next's own default for actions). The body limits in
 * next.config.ts are raised for the import upload and are global, so `src/proxy.ts` answers anything larger that
 * declares its Content-Length with REQUEST_TOO_LARGE_MESSAGE. No other form posts a file or long text.
 */
export const ACTION_MAX_REQUEST_BYTES = 1024 * 1024;
/** The proxy's answer (413, text/plain) to a post above ACTION_MAX_REQUEST_BYTES. */
export const REQUEST_TOO_LARGE_MESSAGE = "The request is too large.";

/** Import upload cap (/data), for the whole selection: checked in the browser before uploading and again on the server. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/**
 * The cap for a selection that is exactly one JSON backup (unpacked size; a backup inside a zip counts the same). A
 * backup cannot be split and is how an account moves between instances, so the app must read back any backup it
 * writes: at about 207 bytes per plain entry, 50 000 entries (IMPORT_MAX_ROWS) are about 10 MB. Every other
 * selection keeps IMPORT_MAX_BYTES; the larger cap applies only once the content is known to be a backup.
 */
export const IMPORT_MAX_BACKUP_BYTES = 64 * 1024 * 1024;
/** Max CSV data rows / backup transactions + transfers per import (whole selection). */
export const IMPORT_MAX_ROWS = 50_000;
/** Max files selected for one import (/data). */
export const IMPORT_MAX_FILES = 50;
/**
 * The largest import request accepted: one backup of IMPORT_MAX_BACKUP_BYTES plus room for the multipart overhead.
 * Must equal `serverActions.bodySizeLimit` and `proxyClientMaxBodySize` in next.config.ts; `src/proxy.ts` answers
 * anything larger with `IMPORT_TOO_LARGE_MESSAGE` before Next.js would refuse it with its own, generic error.
 */
export const IMPORT_MAX_REQUEST_BYTES = 65 * 1024 * 1024;
/** What the import panel shows when the server refuses an upload as too large (sent as text/plain by the proxy). */
export const IMPORT_TOO_LARGE_MESSAGE =
  "The upload is too large: the selected files can be at most 5 MB in total, or 64 MB for a single backup. Import them in smaller groups, or split a large CSV file.";

/** A size in MB for messages: whole numbers as they are, otherwise rounded up to one decimal (never "64.0" for 64 MB + 1). */
const mb = (bytes: number) => {
  const v = bytes / 1024 / 1024;
  return Number.isInteger(v) ? String(v) : (Math.ceil(v * 10) / 10).toFixed(1);
};

/** A single file whose name allows the backup limit before its content has been read (the browser's check). */
export const mayBeBackupFile = (files: readonly { name: string }[]) => files.length === 1 && /\.(json|zip)$/i.test(files[0].name);

/** The selection is over IMPORT_MAX_BYTES (not a backup): the message says how to make it smaller. */
export const importTooLargeMessage = (fileCount: number) =>
  fileCount === 1
    ? `The file is larger than ${mb(IMPORT_MAX_BYTES)} MB. Split it into smaller files and import them one by one.`
    : `The selected files are larger than ${mb(IMPORT_MAX_BYTES)} MB in total. Import them in smaller groups.`;

/** A backup over IMPORT_MAX_BACKUP_BYTES: a backup cannot be split, so the message gives only the sizes. */
export const backupTooLargeMessage = (bytes: number, zipName?: string) =>
  `${zipName === undefined ? "The backup is" : `The backup in “${zipName}” is`} ${mb(bytes)} MB${zipName === undefined ? "" : " once unpacked"}; ` +
  `a backup can be at most ${mb(IMPORT_MAX_BACKUP_BYTES)} MB.`;
