"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { NewCategoryState } from "@/app/(app)/transactions/actions";
import { Button, FieldError, Input } from "@/components/ui";
import { focusIsFree } from "@/components/ui/focus";
import { OUTDATED_MESSAGE } from "@/lib/action-failure";
import { isComposing } from "@/lib/ime";
import { LOST_MESSAGE, refreshWhenAnswered, withLostAnswer } from "@/lib/lost-answer";

type Kind = "expense" | "income";
type Created = NonNullable<NewCategoryState["category"]>;
type Action = (prev: NewCategoryState, formData: FormData) => Promise<NewCategoryState>;

/**
 * "+ New category" inside the entry form's category picker: a dashed pill that opens a name field with Add and
 * Cancel, creating a category of `kind` through `action` without leaving the form (it sits inside the entry
 * <form>, so it has no <form> of its own and its field has no `name`: nothing extra is posted). Enter adds, Escape
 * cancels (and does not close the dialog around it). On success `onCreated` gets the new category, which the form
 * selects, unless the user has cancelled, picked another one or switched the kind meanwhile: the category then only
 * joins the others.
 */
export function NewCategoryInline({
  kind,
  action,
  onCreated,
  onOutdated,
  idPrefix = "",
  pillClassName,
}: {
  kind: Kind;
  action: Action;
  onCreated: (category: Created) => void;
  /** The app has been updated since the page was opened, and only a reload helps: the form keeps what was typed. */
  onOutdated: () => void;
  idPrefix?: string;
  /** The look of the closed "+ New category" pill (the form's dashed pill). */
  pillClassName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputId = `${idPrefix}newCategoryName`;
  const noun = kind === "expense" ? "expense" : "income";
  // Counts the requests and the cancels: an answer that is not to the latest request has nothing to do here any more.
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  function submit() {
    const data = new FormData();
    data.set("kind", kind);
    data.set("name", name);
    const current = ++request.current;
    startTransition(async () => {
      const result = await withLostAnswer(action)({}, data);
      // It may have been added: the refreshed form then offers it.
      if (result.message === LOST_MESSAGE) void refreshWhenAnswered(router.refresh);
      if (current !== request.current) return;
      if (result.message === OUTDATED_MESSAGE) onOutdated();
      if (result.ok && result.category) {
        setOpen(false);
        setName("");
        setError(undefined);
        onCreated(result.category);
      } else {
        setError(result.fieldErrors?.name ?? result.message ?? "Could not add the category.");
        // Back to the name, unless the user has gone on to another field of the form meanwhile.
        if (focusIsFree(boxRef.current)) inputRef.current?.focus();
      }
    });
  }

  function cancel() {
    request.current++;
    setOpen(false);
    setName("");
    setError(undefined);
    // After the field unmounts: focus back on the pill that opened it.
    requestAnimationFrame(() => toggleRef.current?.focus());
  }

  if (!open) {
    return (
      <button
        ref={toggleRef}
        type="button"
        className={pillClassName}
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      >
        + New category
      </button>
    );
  }

  return (
    <div ref={boxRef} className="w-full space-y-1.5">
      <label htmlFor={inputId} className="sr-only">
        New {noun} category name
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={inputRef}
          id={inputId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (isComposing(e.nativeEvent)) return;
            if (e.key === "Enter") {
              // Not the entry form's submit.
              e.preventDefault();
              if (!pending) submit();
            } else if (e.key === "Escape") {
              // Marked handled, so the dialog around the form stays open.
              e.preventDefault();
              cancel();
            }
          }}
          maxLength={40}
          autoComplete="off"
          placeholder={`New ${noun} category`}
          error={error}
          className="min-w-0 flex-1 sm:max-w-64"
        />
        <Button type="button" size="sm" pending={pending} onClick={submit}>
          {pending ? "Adding…" : "Add"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={cancel}>
          Cancel
        </Button>
      </div>
      <FieldError id={inputId}>{error}</FieldError>
    </div>
  );
}
