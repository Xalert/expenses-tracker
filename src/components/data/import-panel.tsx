"use client";

import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type DragEvent } from "react";
import { previewImportAction, runImportAction, type ImportActionState } from "@/app/(app)/data/actions";
import { Button, Card, FormError } from "@/components/ui";
import { focusIsFree } from "@/components/ui/focus";
import { sayOnPage } from "@/components/ui/page-notice";
import { ChevronIcon } from "@/components/ui/picker-icons";
import { useLateAnswer } from "@/components/ui/use-late-answer";
import { knownActionFailure } from "@/lib/action-failure";
import {
  IMPORT_MAX_BACKUP_BYTES,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_MAX_ROWS,
  IMPORT_TOO_LARGE_MESSAGE,
  importTooLargeMessage,
  mayBeBackupFile,
} from "@/lib/constants";
import { refreshWhenAnswered } from "@/lib/lost-answer";
import type { ImportPreview } from "@/server/import";
import { cn } from "@/lib/cn";
import {
  ImportSuccess,
  PreviewCard,
  PreviewDifferences,
  UnpairedOption,
  fileSize,
  hasSomethingToImport,
  importLabel,
  plural,
} from "./import-preview";

const MB = IMPORT_MAX_BYTES / 1024 / 1024;
const BACKUP_MB = IMPORT_MAX_BACKUP_BYTES / 1024 / 1024;

const LOST_PREVIEW_MESSAGE = "The upload failed. Check your connection (and any proxy upload limit) and try again.";

/**
 * The connection can break, or a proxy give up, while the server goes on writing: not "failed", since trying again adds
 * everything twice when existing entries are not skipped.
 */
const LOST_IMPORT_MESSAGE =
  "No confirmation from the server: the import may or may not have been saved. Preview it again with “Skip transactions that already exist” ticked to see what is missing.";

/** Said of an import that was not stored, or may not be, once its page has been left. */
const unfinishedImport = ({ error }: ImportActionState) =>
  error ?? "Nothing was imported: your account changed after the preview. Preview the import again to see what is in the way.";

/** The user guide to importing (formats, Spendee, time zones, limits); the app does not serve its docs itself. */
export const IMPORTING_GUIDE_URL = "https://github.com/xalert/expenses-tracker/blob/main/docs/IMPORTING.md";

/**
 * The browser's IANA time zone. Spendee timestamps are dated in the account's time zone when it has one, else in
 * this one (the server validates it, UTC otherwise).
 */
function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
}

/**
 * The contents of the chosen files as they are now, or why one cannot be read: a browser may refuse a file that was
 * saved again after it was chosen (or, sent as it is, cut it off at its old size), and a dropped folder looks like a
 * file.
 */
async function readFiles(files: File[]): Promise<{ contents: File[] } | { error: string }> {
  const contents: File[] = [];
  for (const f of files) {
    try {
      contents.push(new File([await f.arrayBuffer()], f.name));
    } catch {
      return {
        error: `“${f.name}” cannot be read. If it changed after you chose it, choose ${files.length > 1 ? "all the files" : "it"} again; a folder cannot be imported, only the files in it.`,
      };
    }
  }
  return { contents };
}

/**
 * Two-step import: the chosen Files stay in state, a preview reads them, and each step uploads what it read with a
 * fresh FormData (the server re-validates on confirm; a preview is never trusted). Changing the files or an option
 * discards the preview, also one still being prepared, and nothing can be changed while an import is being written, so
 * what is confirmed is always what was previewed. Several files are one import. Files come from the
 * (visually hidden, label-wrapped) file input or are dropped on the drop area; both just replace the selection.
 * An import that is not stored is said over the page when /data has been left since.
 */
export function ImportPanel({
  groupCount = 1,
  targetGroup = null,
}: {
  /** How many wallet groups the user has. */
  groupCount?: number;
  /** The group new wallets go into (the selected one, else the default group); shown from two groups. */
  targetGroup?: string | null;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [unpairedAsEntries, setUnpairedAsEntries] = useState(false);
  const [state, setState] = useState<ImportActionState | null>(null);
  /** The preview the user confirmed, to say so when the confirmation's numbers differ from it. */
  const [previewed, setPreviewed] = useState<ImportPreview | null>(null);
  const [step, setStep] = useState<"preview" | "import" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pending, startTransition] = useTransition();
  const importing = pending && step === "import";
  /** Counts the selections and requests: an answer that is no longer about the current one is dropped. */
  const current = useRef(0);
  /** What the preview read from the files; the confirmation sends it again, whatever became of them since. */
  const previewedFiles = useRef<File[]>([]);
  const sectionRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const { refused, shown } = useLateAnswer<ImportActionState>((answer) => sayOnPage(unfinishedImport(answer)));

  // Move focus to the outcome so screen readers read it and keyboard users land next to the next action.
  useEffect(() => {
    if (!state) return;
    shown(state);
    if (focusIsFree(sectionRef.current)) resultRef.current?.focus();
  }, [state, shown]);

  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  // One .json or .zip may be a backup, which has its own, larger limit; the server checks what it really is.
  const maxBytes = mayBeBackupFile(files) ? IMPORT_MAX_BACKUP_BYTES : IMPORT_MAX_BYTES;
  const tooBig = totalBytes > maxBytes;
  const tooMany = files.length > IMPORT_MAX_FILES;

  function reset(next: { files?: File[]; skip?: boolean }) {
    current.current++;
    if (next.files !== undefined) {
      setFiles(next.files);
      setUnpairedAsEntries(false);
    }
    if (next.skip !== undefined) setSkipDuplicates(next.skip);
    setState(null);
  }

  function submit(kind: "preview" | "import", unpaired = unpairedAsEntries) {
    if (files.length === 0) return;
    if (tooMany) {
      setState({
        error: `${files.length} files were selected; the limit is ${IMPORT_MAX_FILES} per import.`,
      });
      return;
    }
    if (tooBig) {
      setState({
        error:
          maxBytes === IMPORT_MAX_BACKUP_BYTES
            ? `The file is larger than ${BACKUP_MB} MB, the limit for a backup.`
            : importTooLargeMessage(files.length),
      });
      return;
    }
    const confirmed = kind === "import" ? (state?.preview ?? null) : null;
    const request = ++current.current;
    setStep(kind);
    setPreviewed(confirmed);
    /**
     * After an `await` a state update is no longer part of the transition. Without one of its own it would show for a moment
     * before the page that has been waiting for this answer replaces the panel, and count as shown.
     */
    const answer = (next: ImportActionState) =>
      startTransition(() => {
        setState(next);
        if (next.result?.imported) {
          setFiles([]);
          setUnpairedAsEntries(false);
        }
      });
    startTransition(async () => {
      if (kind === "preview") {
        const read = await readFiles(files);
        if (request !== current.current) return;
        if ("error" in read) return answer(read);
        previewedFiles.current = read.contents;
      }
      const fd = new FormData();
      for (const f of previewedFiles.current) fd.append("file", f);
      fd.set("skipDuplicates", skipDuplicates ? "on" : "off");
      fd.set("unpairedTransfers", unpaired ? "on" : "off");
      fd.set("timeZone", browserTimeZone());
      if (confirmed) fd.set("groupId", String(confirmed.targetGroupId));
      try {
        const next = await (kind === "preview" ? previewImportAction(fd) : runImportAction(fd));
        if (request !== current.current) return;
        if (next.result?.imported && inputRef.current) inputRef.current.value = "";
        if (kind === "import" && !next.result?.imported) refused(next);
        answer(next);
      } catch (err) {
        unstable_rethrow(err);
        if (request !== current.current) return;
        // src/proxy.ts refuses an oversized upload with this exact message (a text/plain 413 the client turns into
        // an Error); anything else without a known cause is a connection or proxy problem.
        const cause =
          err instanceof Error && err.message === IMPORT_TOO_LARGE_MESSAGE
            ? IMPORT_TOO_LARGE_MESSAGE
            : knownActionFailure(err);
        const next = { error: cause ?? (kind === "import" ? LOST_IMPORT_MESSAGE : LOST_PREVIEW_MESSAGE) };
        if (kind === "import") {
          refused(next);
          if (!cause) void refreshWhenAnswered(() => router.refresh());
        }
        answer(next);
      }
    });
  }

  /** The unpaired-transfers option changes what is imported, so it re-runs the preview right away. */
  function toggleUnpaired(on: boolean) {
    setUnpairedAsEntries(on);
    submit("preview", on);
  }

  /** Cancel on the preview: back to the start (no files, no preview), focus on the file input. */
  function cancel() {
    reset({ files: [] });
    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.focus();
    }
  }

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    if (importing) return;
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length === 0) return;
    // The input keeps no stale selection: the dropped files in state are what is uploaded.
    if (inputRef.current) inputRef.current.value = "";
    reset({ files: dropped });
  }

  const preview = state?.result ?? state?.preview;
  const imported = state?.result?.imported === true;
  const unpairedOption =
    preview && (preview.unpairedTransfers > 0 || unpairedAsEntries) ? (
      <UnpairedOption
        checked={unpairedAsEntries}
        disabled={pending}
        count={preview.unpairedTransfers}
        onChange={toggleUnpaired}
      />
    ) : null;

  return (
    <section ref={sectionRef} aria-labelledby="import-heading" className="min-w-0">
      <h2 id="import-heading" className="mb-3 text-lg font-extrabold tracking-tight text-foreground">
        Import
      </h2>
      <Card className="space-y-4 p-4 sm:p-6">
        <label
          onDragEnter={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={onDrop}
          className={cn(
            "flex min-h-32 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-[1.5px] border-dashed px-4 py-6 text-center transition-colors",
            "has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring",
            dragging ? "border-accent bg-accent-soft" : "border-border-strong bg-background hover:bg-surface-muted",
          )}
        >
          <input
            ref={inputRef}
            id="import-file"
            name="file"
            type="file"
            multiple
            accept=".json,.csv,.tsv,.txt,.zip,application/json,text/csv,text/tab-separated-values,text/plain,application/zip"
            aria-labelledby="import-file-label"
            aria-describedby="import-file-hint"
            aria-invalid={tooBig || tooMany || undefined}
            disabled={importing}
            // Emptied when the picker opens: choosing the file the input still holds (a corrected one) is no change.
            onClick={(e) => {
              e.currentTarget.value = "";
            }}
            onChange={(e) => reset({ files: Array.from(e.currentTarget.files ?? []) })}
            className="sr-only"
          />
          <UploadIcon className="size-6 text-muted-foreground" />
          <span id="import-file-label" className="text-sm font-semibold text-foreground">
            Drop files here or{" "}
            <span className="text-accent-hover underline-offset-2 hover:underline">choose files</span>
          </span>
          <span id="import-file-hint" className="text-xs text-balance text-muted-foreground">
            A backup JSON, transactions CSVs, or all of Spendee&rsquo;s per-wallet CSVs at once (or a .zip of them)
          </span>
        </label>

        {files.length > 0 && (
          <div className="space-y-2">
            <ul aria-label="Selected files" className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
              {files.map((f, i) => (
                <li
                  key={i}
                  className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-surface-muted px-3 py-1.5 text-xs text-foreground"
                >
                  <span className="min-w-0 truncate font-semibold" title={f.name}>
                    {f.name}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">· {fileSize(f.size)}</span>
                </li>
              ))}
            </ul>
            {(files.length > 1 || tooBig || tooMany) && (
              <p className={cn("text-xs", tooBig || tooMany ? "font-semibold text-danger" : "text-muted-foreground")}>
                {plural(files.length, "file", "files")} selected · {fileSize(totalBytes)}
                {tooMany && ` — the limit is ${IMPORT_MAX_FILES}`}
                {tooBig && ` — the limit is ${maxBytes / 1024 / 1024} MB in total`}
              </p>
            )}
          </div>
        )}

        <details className="group text-xs text-muted-foreground">
          <summary className="inline-flex min-h-11 list-none [&::-webkit-details-marker]:hidden cursor-pointer items-center gap-1 rounded-full font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <ChevronIcon dir="right" className="size-4 text-muted-foreground transition-transform group-open:rotate-90" />
            What can be imported
          </summary>
          <div className="space-y-2 pb-1 pl-3">
            <p>
              Importing adds to this account: nothing is changed or deleted, and nothing is saved until you confirm.
            </p>
            <p>
              An Expenses Tracker backup (.json) or transactions CSVs (comma, semicolon or tab separated), up to {MB} MB
              (a backup up to {BACKUP_MB} MB) and {IMPORT_MAX_ROWS.toLocaleString("en-US")} rows in total. Several files can be selected and are
              imported together, as one import; a backup has to be imported on its own.
            </p>
            <p>
              Leaving Spendee? Select <strong className="font-semibold text-foreground">all</strong> of its per-wallet
              CSV files together, or one .zip of them: a transfer&rsquo;s two sides are in different wallets&rsquo;
              files and are paired into one transfer. Entries are dated in your account&rsquo;s time zone (Spendee writes
              UTC times), labels are added to the note, amounts are rounded to the currency&rsquo;s decimals, and
              missing wallets (starting at a balance of 0) and categories are created.
            </p>
            <p>
              <a
                href={IMPORTING_GUIDE_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-accent-hover underline underline-offset-2"
              >
                The importing guide
              </a>{" "}
              explains every format and rule in detail.
            </p>
          </div>
        </details>

        <div className="flex items-start gap-3">
          <input
            id="skip-duplicates"
            type="checkbox"
            checked={skipDuplicates}
            disabled={importing}
            onChange={(e) => reset({ skip: e.currentTarget.checked })}
            aria-describedby="skip-duplicates-hint"
            className="mt-0.5 size-4 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
          <div>
            <label htmlFor="skip-duplicates" className="text-sm font-semibold text-foreground">
              Skip transactions that already exist
            </label>
            <p id="skip-duplicates-hint" className="text-xs text-muted-foreground">
              Same wallet, type, category, date, amount and note (transfers: both wallets, date, both amounts and note).
              Matched one for one: if the file has 3 identical entries and your account has 1, 2 are added.
            </p>
          </div>
        </div>

        {/* Not beside a preview: it names each wallet's group, which stays when another tab chooses another group. */}
        {groupCount >= 2 && targetGroup && !preview?.ok && (
          <p className="text-xs wrap-anywhere text-muted-foreground">
            Wallets created by an import go into{" "}
            <strong className="font-semibold text-foreground">{targetGroup}</strong>; choose another group in the top
            bar first to change that. A backup can name its own groups.
          </p>
        )}

        <div>
          <p className="hidden pb-3 text-sm text-muted-foreground noscript:block">
            Importing needs JavaScript, which is switched off in this browser.
          </p>
          <Button
            variant={preview?.ok && !imported ? "secondary" : "primary"}
            onClick={() => submit("preview")}
            disabled={files.length === 0 || pending}
            pending={pending && step === "preview"}
          >
            {pending && step === "preview" ? "Checking file…" : "Preview import"}
          </Button>

          <div
            ref={resultRef}
            tabIndex={-1}
            aria-live="polite"
            className="rounded-2xl outline-none not-empty:mt-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {state?.error && <FormError message={state.error} />}
            {imported && state?.result && <ImportSuccess result={state.result} previewed={previewed} />}
            {!imported && preview && (
              <PreviewCard
                preview={preview}
                groupCount={groupCount}
                note={state?.result ? <PreviewDifferences previewed={previewed} result={state.result} /> : undefined}
                option={unpairedOption}
                actions={
                  preview.ok ? (
                    <>
                      <Button variant="secondary" onClick={cancel} disabled={pending}>
                        Cancel
                      </Button>
                      {hasSomethingToImport(preview) && (
                        <Button
                          onClick={() => submit("import")}
                          disabled={pending}
                          pending={importing}
                        >
                          {importing ? "Importing…" : importLabel(preview)}
                        </Button>
                      )}
                    </>
                  ) : null
                }
              />
            )}
          </div>
        </div>
      </Card>
    </section>
  );
}

/** An arrow into a tray: the drop area's icon. Decorative. */
function UploadIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 15V3M7 8l5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}
