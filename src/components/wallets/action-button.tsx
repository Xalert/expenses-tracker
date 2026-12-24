"use client";

import { FormError, SubmitButton, type ButtonSize, type ButtonVariant } from "@/components/ui";
import { useActionDone } from "@/components/ui/use-action-done";
import type { FormState } from "@/lib/form";
import type { About } from "@/lib/lost-answer";

/**
 * One-click action (archive, unarchive, delete) as a tiny form. Optional `confirm` message asks first; the message of
 * a refusal, else its first field error, is shown below the button; when the button is gone by then (its menu or row was
 * closed), it is said there or over the page, after `about` ("The wallet “Cash” was not archived."). `onDone` runs once with
 * each `ok` result (the wallet page's "⋯" menu closes itself, the Groups card says what was done); `role="menuitem"` puts the
 * button in such a menu.
 */
export function ActionButton({
  action,
  label,
  pendingLabel,
  confirmMessage,
  variant = "secondary",
  size = "sm",
  className,
  buttonClassName,
  role,
  onDone,
  about,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  label: string;
  pendingLabel?: string;
  confirmMessage?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  buttonClassName?: string;
  role?: "menuitem";
  /** `open` is false when the button is gone by then. */
  onDone?: (result: FormState, open: boolean) => void;
  about: About;
}) {
  const [state, formAction] = useActionDone(action, about, onDone);
  // The form has no fields of its own, so an error on one (`walletId`: "Wallet not found.") has nowhere else to show.
  const error = state.ok ? undefined : (state.message ?? Object.values(state.fieldErrors ?? {})[0]);

  return (
    <form
      action={formAction}
      className={className}
      onSubmit={(e) => {
        if (confirmMessage && !window.confirm(confirmMessage)) e.preventDefault();
      }}
    >
      <SubmitButton variant={variant} size={size} pendingLabel={pendingLabel} role={role} className={buttonClassName}>
        {/* A label with a name in it ("Archive <group>") is cut rather than widening the page; pass a `max-w-full`. */}
        <span className="truncate">{label}</span>
      </SubmitButton>
      <FormError message={error} className="mt-2" />
    </form>
  );
}
