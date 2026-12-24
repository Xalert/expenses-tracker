import "server-only";
import { Unzip, UnzipInflate, unzipSync, type UnzipFileInfo } from "fflate";
import { looksLikeBackup } from "@/lib/backup-format";
import { IMPORT_MAX_BACKUP_BYTES, IMPORT_MAX_BYTES, IMPORT_MAX_FILES, backupTooLargeMessage } from "@/lib/constants";
import type { ImportFileInput } from "./import";

// Turning uploaded files into the importer's input: text files as they are, and a .zip (e.g. Spendee's per-wallet
// CSVs packed together) unpacked into its importable files. Zips are recognised by their content (the `PK` header),
// like every other format, not by the file name.

export type UploadedFile = { name: string; bytes: Uint8Array };

/** File types taken from inside a zip (what the file picker accepts); everything else in it is skipped. */
const IMPORTABLE = /\.(csv|tsv|txt|json)$/i;
const MB = IMPORT_MAX_BYTES / 1024 / 1024;

/** A local file header (`PK\x03\x04`) or the end record of an empty zip (`PK\x05\x06`). */
export function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6))
  );
}

/** The start of a file, only to see whether it is a backup: it may end in the middle of a character. */
const decodeHead = (bytes: Uint8Array) => new TextDecoder("utf-8").decode(bytes);

/**
 * The text of a file, or null when its encoding is not certain. UTF-16 is known by its byte order mark (Excel's
 * "Unicode Text"); anything else has to be valid UTF-8. Excel's plain "CSV" on Windows is not: read leniently, each of
 * its accented letters would be stored as a replacement character, in the names of new wallets and categories too.
 */
function decodeFile(bytes: Uint8Array): string | null {
  const [a, b] = bytes;
  const encoding = a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Text of every upload, with zips unpacked (their files named `archive.zip › Joint.csv`). The unpacked size counts
 * towards the same limit as plain files: 5 MB for the selection, or IMPORT_MAX_BACKUP_BYTES when the selection is
 * one backup (a plain file, or the only importable file in a zip, named `.json`, that starts like one: for the zip,
 * only the first bytes of that file are inflated to tell; the importer then checks the content again). It is checked against the sizes the zips declare before anything is inflated (so a
 * zip bomb is refused cheaply) and again on the inflated data. Folders, macOS metadata (`__MACOSX/`, dot files) and
 * other file types inside a zip are skipped; nested zips are not opened.
 */
export function expandUploads(uploads: UploadedFile[]): { ok: true; files: ImportFileInput[] } | { ok: false; error: string } {
  // First pass: what each zip holds and the sizes it declares, without inflating anything.
  const listed = new Map<UploadedFile, { name: string; size: number }[]>();
  for (const upload of uploads) {
    if (!isZip(upload.bytes)) continue;
    const entries: { name: string; size: number }[] = [];
    const read = readZip(upload, (f) => {
      if (importable(f.name)) entries.push({ name: f.name, size: f.originalSize });
      return false;
    });
    if (!read.ok) return read;
    if (entries.length === 0) return { ok: false, error: `“${upload.name}” contains no CSV or JSON files to import.` };
    listed.set(upload, entries);
  }

  const plain = uploads.filter((u) => !listed.has(u));
  const zipped = [...listed.values()].flat();
  let backup = false;
  if (plain.length === 1 && zipped.length === 0) backup = looksLikeBackup(decodeHead(plain[0].bytes.subarray(0, 256)));
  if (plain.length === 0 && zipped.length === 1 && /\.json$/i.test(zipped[0].name)) {
    const [upload] = listed.keys();
    const head = zipEntryHead(upload.bytes, zipped[0].name);
    // A head that could not be read streaming leaves the decision to the inflated content below.
    backup = head === null || looksLikeBackup(decodeHead(head));
  }
  const limit = backup ? IMPORT_MAX_BACKUP_BYTES : IMPORT_MAX_BYTES;
  const tooLarge = (zip: string, size: number) =>
    backup
      ? backupTooLargeMessage(size, zip)
      : `The files in “${zip}” are larger than ${MB} MB in total once unpacked. Import them in smaller groups.`;

  let declared = plain.reduce((n, u) => n + u.bytes.length, 0);
  for (const [upload, entries] of listed) {
    declared += entries.reduce((n, e) => n + e.size, 0);
    if (declared > limit) return { ok: false, error: tooLarge(upload.name, declared) };
  }

  // Second pass: inflate, then check the real sizes (a zip may declare less than it holds).
  const files: ImportFileInput[] = [];
  const unreadable: string[] = [];
  const add = (name: string, bytes: Uint8Array) => {
    const text = decodeFile(bytes);
    if (text === null) unreadable.push(`“${name}”`);
    else files.push({ name, text });
  };
  let total = plain.reduce((n, u) => n + u.bytes.length, 0);
  for (const upload of uploads) {
    if (!listed.has(upload)) {
      add(upload.name, upload.bytes);
      continue;
    }
    const read = readZip(upload, (f) => importable(f.name));
    if (!read.ok) return read;
    const names = Object.keys(read.entries).sort((a, b) => a.localeCompare(b));
    // The lone zipped `.json` whose head could not be read before: its content decides, before it is decoded.
    if (backup && names.length === 1 && !looksLikeBackup(decodeHead(read.entries[names[0]].subarray(0, HEAD_BYTES)))) {
      const size = read.entries[names[0]].length;
      if (size > IMPORT_MAX_BYTES) {
        return { ok: false, error: `The files in “${upload.name}” are larger than ${MB} MB in total once unpacked. Import them in smaller groups.` };
      }
    }
    for (const name of names) {
      total += read.entries[name].length;
      add(`${upload.name} › ${name}`, read.entries[name]);
    }
    if (total > limit) return { ok: false, error: tooLarge(upload.name, total) };
  }
  if (unreadable.length > 0) {
    const [is, it, file] = unreadable.length === 1 ? ["is", "it", "file"] : ["are", "them", "files"];
    return {
      ok: false,
      error:
        `${unreadable.join(", ")} ${is} not saved as UTF-8 text, so letters such as é or ü cannot be read for certain. ` +
        `Save ${it} again with the encoding UTF-8 (in Excel: Save As → “CSV UTF-8”) and choose the new ${file}.`,
    };
  }
  if (files.length > IMPORT_MAX_FILES) {
    const counting = listed.size > 0 ? " (counting the files inside zips)" : "";
    return { ok: false, error: `${files.length} files were selected${counting}; the limit is ${IMPORT_MAX_FILES} per import.` };
  }
  return { ok: true, files };
}

const HEAD_BYTES = 256;
/** Compressed bytes pushed at a time while looking for a head: each push inflates to at most about 1 MB. */
const HEAD_CHUNK = 1024;

/**
 * The first HEAD_BYTES (fewer if it is shorter) of the file `name` in `zip`, inflating only as much of it as that
 * takes (fflate's streaming Unzip, fed small chunks and stopped once the head is there); null when it cannot be read
 * that way (the caller then decides on the fully inflated file).
 */
export function zipEntryHead(zip: Uint8Array, name: string): Uint8Array | null {
  let head = new Uint8Array(0);
  let done = false;
  let failed = false;
  try {
    const unzip = new Unzip((file) => {
      if (file.name !== name || done) return;
      file.ondata = (err, data, final) => {
        if (done) return;
        if (err) {
          failed = done = true;
          return;
        }
        const next = new Uint8Array(Math.min(HEAD_BYTES, head.length + data.length));
        next.set(head);
        next.set(data.subarray(0, next.length - head.length), head.length);
        head = next;
        if (head.length >= HEAD_BYTES || final) done = true;
      };
      file.start();
    });
    unzip.register(UnzipInflate);
    for (let i = 0; i < zip.length && !done; i += HEAD_CHUNK) unzip.push(zip.subarray(i, i + HEAD_CHUNK), i + HEAD_CHUNK >= zip.length);
  } catch {
    return null;
  }
  return done && !failed ? head : null;
}

/** Folders, macOS metadata, dot files and other file types inside a zip are not imported. */
function importable(path: string): boolean {
  const base = path.split("/").pop() ?? "";
  return !path.endsWith("/") && !path.startsWith("__MACOSX/") && !base.startsWith(".") && IMPORTABLE.test(base);
}

/** The files of `upload` that `filter` keeps, inflated; an error when it is not a readable zip. */
function readZip(
  upload: UploadedFile,
  filter: (f: UnzipFileInfo) => boolean,
): { ok: true; entries: Record<string, Uint8Array> } | { ok: false; error: string } {
  try {
    return { ok: true, entries: unzipSync(upload.bytes, { filter }) };
  } catch (err) {
    return {
      ok: false,
      error: `“${upload.name}” could not be read as a zip file (${err instanceof Error ? err.message : "unreadable"}). Unpack it and select the files instead.`,
    };
  }
}
