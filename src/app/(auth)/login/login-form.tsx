"use client";

import { useActionState } from "react";
import { Field, FormError, Input, SubmitButton } from "@/components/ui";
import { useFocusInvalid } from "@/components/ui/use-focus-invalid";
import { initialFormState } from "@/lib/form";
import { BrowserTimeZoneInput } from "../browser-time-zone-input";
import { loginAction } from "./actions";

export function LoginForm() {
  const [state, formAction] = useActionState(loginAction, initialFormState);
  const formRef = useFocusInvalid(state);
  const err = state.fieldErrors ?? {};

  return (
    <form ref={formRef} action={formAction} className="space-y-5" noValidate>
      <FormError message={state.message} />
      <BrowserTimeZoneInput />
      <Field id="identifier" label="User ID or email" error={err.identifier}>
        <Input
          id="identifier"
          name="identifier"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          defaultValue={state.values?.identifier}
          error={err.identifier}
        />
      </Field>
      <Field id="password" label="Password" error={err.password}>
        <Input id="password" name="password" type="password" autoComplete="current-password" required error={err.password} />
      </Field>
      <SubmitButton className="w-full" pendingLabel="Signing in…">
        Sign in
      </SubmitButton>
    </form>
  );
}
