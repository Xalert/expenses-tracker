"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession } from "@/lib/auth";
import { trustProxy } from "@/lib/config";
import { MAX_PASSWORD_LENGTH } from "@/lib/constants";
import { formValues, zodErrorState, type FormState } from "@/lib/form";
import { clientAddress, identifierKey, passwordLimiters, tooManyAttemptsMessage } from "@/lib/rate-limit";
import { SIGN_IN_IDENTIFIER_MAX } from "@/lib/user-id";
import { adoptTimeZoneIfUnset, authenticateUser, deleteExpiredSessions } from "@/server/users";

const INVALID = "Invalid user ID, email or password";

// Longer than anything that can name an account or be its password: refused with the ordinary answer (no rule is
// revealed), before the identifier becomes a limiter key or the password reaches the hash.
const schema = z.object({
  identifier: z.string().trim().min(1, "Enter your user ID or email.").max(SIGN_IN_IDENTIFIER_MAX),
  password: z.string().min(1, "Enter your password.").max(MAX_PASSWORD_LENGTH),
});

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData, ["password"]);
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    if (parsed.error.issues.some((i) => i.code === "too_big")) {
      // An over-long identifier is not echoed back either.
      const identifier = (values.identifier ?? "").length > SIGN_IN_IDENTIFIER_MAX ? "" : (values.identifier ?? "");
      return { message: INVALID, values: { ...values, identifier } };
    }
    return zodErrorState(parsed.error, values);
  }

  // Refused before the password is checked, with the same message whether or not the account exists.
  const limits = passwordLimiters();
  const idKey = identifierKey(parsed.data.identifier);
  const address = clientAddress((await headers()).get("x-forwarded-for"), trustProxy());
  const addrKey = address === null ? null : `ip:${address}`;
  const wait = Math.max(limits.identifier.retryAfterMs(idKey), addrKey ? limits.address.retryAfterMs(addrKey) : 0);
  if (wait > 0) return { message: tooManyAttemptsMessage(wait), values };
  // Counted as a failure before the (slow) password check, in the same synchronous step as the test above, so
  // parallel attempts cannot all get past the limit; a success takes it back.
  limits.identifier.recordFailure(idKey);
  if (addrKey) limits.address.recordFailure(addrKey);

  let user: Awaited<ReturnType<typeof authenticateUser>>;
  try {
    user = await authenticateUser(parsed.data.identifier, parsed.data.password);
  } catch (err) {
    // No answer (e.g. the database is down) is not a wrong password.
    limits.identifier.undoFailure(idKey);
    if (addrKey) limits.address.undoFailure(addrKey);
    throw err;
  }
  if (!user) return { message: INVALID, values };

  limits.identifier.reset(idKey);
  if (addrKey) limits.address.undoFailure(addrKey); // a success never counts against the address
  // The browser's zone (hidden field) becomes the account's only when it has none yet; invalid values are ignored.
  await adoptTimeZoneIfUnset(user.id, formData.get("timeZone"));
  await deleteExpiredSessions(); // every account's; createSession then only adds one
  // The password was changed since it was checked above: that change signed every other device out, so this one too.
  const signedIn = await createSession(user.id, { ifPasswordHash: user.passwordHash });
  if (signedIn === false) return { message: INVALID, values };
  redirect("/");
}
