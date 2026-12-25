"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { getGroupScope } from "@/lib/group-scope";
import { looksLikeBackup } from "@/lib/backup-format";
import { isServiceError } from "@/lib/errors";
import { parseIdText } from "@/lib/ids";
import {
  IMPORT_MAX_BACKUP_BYTES,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  backupTooLargeMessage,
  importTooLargeMessage,
} from "@/lib/constants";
import {
  previewImport,
  runImport,
  type ImportFileInput,
  type ImportOptions,
  type ImportPreview,
  type ImportResult,
} from "@/server/import";
import { expandUploads, isZip } from "@/server/import-upload";

/**
 * What the /data import panel shows. `error` is a request-level failure (no file, too large, too many); problems
 * inside the files are in `preview.problems`.
 */
export type ImportActionState = {
  error?: string;
  fileNames?: string[];
  preview?: ImportPreview;
  result?: ImportResult;
};

async function readUpload(
  formData: FormData,
): Promise<{ ok: true; files: ImportFileInput[]; opts: ImportOptions } | { ok: false; error: string }> {
  const uploads = formData.getAll("file").filter((f): f is File => f instanceof File && !(f.name === "" && f.size === 0));
  if (uploads.length === 0) return { ok: false, error: "Choose a file to import." };
  if (uploads.length > IMPORT_MAX_FILES) {
    return { ok: false, error: `${uploads.length} files were selected; the limit is ${IMPORT_MAX_FILES} per import.` };
  }
  const total = uploads.reduce((n, f) => n + f.size, 0);
  if (total > IMPORT_MAX_BYTES) {
    // Only one backup (or one zip, which may hold one: its unpacked size is checked in expandUploads) may be larger;
    // the first bytes say which, so a large CSV is refused here without being read.
    const head = uploads.length === 1 ? new Uint8Array(await uploads[0].slice(0, 256).arrayBuffer()) : null;
    const backup = head !== null && looksLikeBackup(new TextDecoder("utf-8").decode(head));
    if (head === null || !(backup || isZip(head)) || total > IMPORT_MAX_BACKUP_BYTES) {
      return { ok: false, error: backup ? backupTooLargeMessage(total) : importTooLargeMessage(uploads.length) };
    }
  }
  if (uploads.length === 1 && uploads[0].size === 0) return { ok: false, error: "The file is empty." };
  // Zips (Spendee's per-wallet CSVs packed together) are unpacked here; the unpacked size has the same limits.
  const expanded = expandUploads(
    await Promise.all(uploads.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))),
  );
  if (!expanded.ok) return { ok: false, error: expanded.error };
  const timeZone = formData.get("timeZone");
  return {
    ok: true,
    files: expanded.files,
    opts: {
      // Checkbox semantics: on unless explicitly turned off.
      skipDuplicates: formData.get("skipDuplicates") !== "off",
      // Validated (and replaced by UTC when invalid) in the service.
      timeZone: typeof timeZone === "string" ? timeZone : undefined,
      // Off unless explicitly turned on.
      unpairedTransfersAsEntries: formData.get("unpairedTransfers") === "on",
    },
  };
}

/** Step 1: parse + validate + plan. Writes nothing. Called with a FormData built by the import panel. */
export async function previewImportAction(formData: FormData): Promise<ImportActionState> {
  const user = await requireUser();
  const upload = await readUpload(formData);
  if (!upload.ok) return { error: upload.error };
  upload.opts.groupId = (await getGroupScope()).selected?.id;
  return {
    fileNames: upload.files.map((f) => f.name),
    preview: await previewImport(user.id, upload.files, upload.opts),
  };
}

/**
 * Step 2: the same validation again (the preview is never trusted), then one all-or-nothing DB transaction. New wallets
 * go into the group the confirmed preview named (`groupId`), whichever one is selected by now: another tab may have
 * switched it.
 */
export async function runImportAction(formData: FormData): Promise<ImportActionState> {
  const user = await requireUser();
  const upload = await readUpload(formData);
  if (!upload.ok) return { error: upload.error };
  const groupId = formData.get("groupId");
  // Not an id → 0, which the service refuses like a group that is gone.
  upload.opts.groupId = parseIdText(typeof groupId === "string" ? groupId : null) ?? 0;
  const fileNames = upload.files.map((f) => f.name);
  let result: ImportResult;
  try {
    result = await runImport(user.id, upload.files, upload.opts);
  } catch (err) {
    if (isServiceError(err) && err.field === "groupId") {
      return {
        fileNames,
        error:
          "The group for new wallets was archived or deleted after the preview, so nothing was imported. Preview the import again to see where they go now.",
      };
    }
    // Validation should make this unreachable; the DB transaction has rolled back either way.
    console.error("[import] unexpected failure", err);
    return { fileNames, error: "The import failed unexpectedly and nothing was saved. Please try again." };
  }
  if (result.imported) revalidatePath("/", "layout");
  return { fileNames, result };
}
