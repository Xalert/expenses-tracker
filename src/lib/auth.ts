import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions, users } from "@/db/schema";
import { materializeDueRecurring } from "@/server/recurring";
import { deleteExpiredSessions, sessionTouchDue, touchSession } from "@/server/users";
import { shouldUseSecureCookie } from "./config";
import { todayInZone } from "./dates";
import { canonicalTimeZone } from "./time-zone";
import { storedUserAgent } from "./user-agent";
import { displayName } from "./user-id";

/**
 * The session cookie over HTTPS (`Secure`) and over plain HTTP. Two names, because a browser that holds a `Secure`
 * cookie refuses a plain one of the same name from the same host: signed in on https://nas, nobody could stay signed in
 * on http://nas:3000. HTTPS requests carry both; the `Secure` one, read first, is the session in use.
 */
export const SESSION_COOKIE = "et_session";
const HTTP_SESSION_COOKIE = "et_session_http";
const SESSION_COOKIES = [SESSION_COOKIE, HTTP_SESSION_COOKIE];
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type CurrentUser = {
  id: number;
  /** The user ID people sign in with. */
  username: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  /** First name + surname when either is set, otherwise the user ID (`displayName` in src/lib/user-id.ts). */
  displayName: string;
  /**
   * The account's IANA time zone in canonical spelling, or null (none set, or one this runtime does not know). "Today"
   * for this user is `todayInZone(user.timeZone)` (src/lib/dates.ts); pass it into services and client components.
   */
  timeZone: string | null;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The tokens of this request's session cookies, the one in use first. */
async function sessionTokens(): Promise<string[]> {
  const store = await cookies();
  return SESSION_COOKIES.flatMap((name) => store.get(name)?.value || []);
}

/**
 * Create a DB session for `userId` and set the session cookie; the user's expired sessions are deleted first. The
 * request's `User-Agent` is stored with it (the Devices list on /account). With `ifPasswordHash` (the hash the password
 * was checked against) nothing happens, and the answer is false, when the password has been changed since. Call from a
 * Server Action only.
 */
export async function createSession(userId: number, opts: { ifPasswordHash?: string } = {}): Promise<boolean> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const requestHeaders = await headers();
  await deleteExpiredSessions(userId);
  const added = await (await getDb()).transaction(async (tx) => {
    // FOR SHARE: a password change either came first (its hash is read here) or waits, and then deletes this session.
    const [user] = await tx.select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId)).for("share");
    if (opts.ifPasswordHash !== undefined && user?.hash !== opts.ifPasswordHash) return false;
    await tx.insert(sessions).values({
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      userAgent: storedUserAgent(requestHeaders.get("user-agent")),
    });
    return true;
  });
  if (!added) return false;

  // COOKIE_SECURE=auto|true|false; auto = secure only when the request came in over HTTPS (reverse proxy).
  const secure = shouldUseSecureCookie(requestHeaders.get("x-forwarded-proto"));
  const store = await cookies();
  store.set(secure ? SESSION_COOKIE : HTTP_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    expires: expiresAt,
  });
  // A plain cookie from before it had its own name would be read first. (A `Secure` one stays: the browser keeps it.)
  if (!secure) store.delete(SESSION_COOKIE);
  return true;
}

/** Delete the sessions of this request's cookies and clear the cookies. Call from a Server Action only. */
export async function destroySession(): Promise<void> {
  const hashes = (await sessionTokens()).map(hashToken);
  if (hashes.length > 0) await (await getDb()).delete(sessions).where(inArray(sessions.tokenHash, hashes));
  await clearSessionCookie();
}

/** Clear the session cookies without touching the database (after the account and its sessions were deleted). */
export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  for (const name of SESSION_COOKIES) store.delete(name);
}

/** sha256 of the current request's session cookie token (what `sessions.tokenHash` stores), or null when there is no cookie. */
export async function currentSessionTokenHash(): Promise<string | null> {
  const [token] = await sessionTokens();
  return token ? hashToken(token) : null;
}

/**
 * The signed-in user, or null. Cached for the duration of a request. Marks the session used (`lastUsedAt`) when its
 * last mark is older than `SESSION_TOUCH_INTERVAL_MS`, so most requests write nothing.
 *
 * It is also where repeating entries become real ones (`materializeDueRecurring`, up to the user's today): every page,
 * Server Action and export route reaches the user through here before it reads anything, and the layout and the page
 * of one render share this cached promise, so the entries exist before either queries. One cheap query when nothing
 * is due. A failure there is logged and does not fail the request (the next request tries again).
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const [token] = await sessionTokens();
  if (!token) return null;

  const db = await getDb();
  const [row] = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      lastUsedAt: sessions.lastUsedAt,
      id: users.id,
      username: users.username,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      timeZone: users.timeZone,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) return null;
  const now = new Date();
  if (row.expiresAt.getTime() <= now.getTime()) {
    await db.delete(sessions).where(eq(sessions.id, row.sessionId));
    return null;
  }
  if (sessionTouchDue(row.lastUsedAt, now)) await touchSession(row.sessionId, now);
  const { id, username, email, firstName, lastName } = row;
  const timeZone = canonicalTimeZone(row.timeZone);
  try {
    await materializeDueRecurring(id, todayInZone(timeZone, now));
  } catch (err) {
    console.error("Could not create the due repeating entries:", err);
  }
  return {
    id,
    username,
    email,
    firstName,
    lastName,
    displayName: displayName(row),
    timeZone,
  };
});

/** The signed-in user; redirects to /login when signed out. Use in the (app) layout, pages and every Server Action. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** For /login and /register: send signed-in users to the dashboard. */
export async function redirectIfSignedIn(): Promise<void> {
  if (await getCurrentUser()) redirect("/");
}
