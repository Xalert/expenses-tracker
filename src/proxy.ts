import { NextResponse, type NextRequest } from "next/server";
import {
  ACTION_MAX_REQUEST_BYTES,
  IMPORT_MAX_REQUEST_BYTES,
  IMPORT_TOO_LARGE_MESSAGE,
  REQUEST_TOO_LARGE_MESSAGE,
} from "@/lib/constants";
import { HOST_MISMATCH_MESSAGE, hostMismatch, hostMismatchLogLine } from "@/lib/origin-check";

/**
 * Explains the one failure a misconfigured reverse proxy causes: Next.js refuses every Server Action whose Origin
 * does not match the Host / X-Forwarded-Host it received, with a bare 500 (see src/lib/origin-check.ts). The same
 * check runs here first, so the request is refused with a log line that names the fix and a readable answer:
 *
 * - a fetch action from a hydrated page (`Next-Action` header): 403 `text/plain` with HOST_MISMATCH_MESSAGE, which
 *   the Next.js client throws as the error's message; `src/app/error.tsx` shows it;
 * - a plain form post (no JavaScript yet): 403 with a small HTML page saying the same.
 *
 * Second, an import upload (a Server Action POST to /data) larger than the Server Action body limit: Next.js would refuse
 * it with an error the browser only sees as "An unexpected response was received from the server"; answering it
 * here with a 413 and a `text/plain` body makes the client throw an Error carrying IMPORT_TOO_LARGE_MESSAGE, which
 * the import panel shows. The body limits in next.config.ts are raised for that upload and apply to every action, so
 * any other Server Action or form post (the sign-in and register forms included) larger than ACTION_MAX_REQUEST_BYTES
 * (1 MB) is answered the same way with REQUEST_TOO_LARGE_MESSAGE. Requests without a Content-Length fall through to
 * Next.js's own limit (a reverse proxy may re-chunk a body).
 *
 * Third, a GET whose `Next-URL` header is its own path loses that header, so a page is never intercepted over itself
 * (`withoutNextUrl`).
 *
 * Nothing else is touched: other methods and requests that pass the check go on unchanged (Next.js still runs its
 * own check). Not an auth layer — every action still calls requireUser().
 */
export function proxy(request: NextRequest) {
  if (request.method === "GET" && request.headers.get("next-url") === request.nextUrl.pathname) {
    return withoutNextUrl(request);
  }
  if (request.method !== "POST") return NextResponse.next();
  const isFetchAction = request.headers.has("next-action");
  const type = request.headers.get("content-type") ?? "";
  const isFormPost = type.startsWith("multipart/form-data") || type.startsWith("application/x-www-form-urlencoded");
  if (!isFetchAction && !isFormPost) return NextResponse.next();

  const mismatch = hostMismatch(request.headers);
  if (!mismatch) return tooLarge(request) ?? NextResponse.next();

  console.error(hostMismatchLogLine(mismatch, request.nextUrl.pathname));
  if (isFetchAction) {
    return new NextResponse(HOST_MISMATCH_MESSAGE, { status: 403, headers: { "content-type": "text/plain" } });
  }
  return new NextResponse(errorPage(), { status: 403, headers: { "content-type": "text/html; charset=utf-8" } });
}

/**
 * A page is never intercepted over itself. The dialog routes (`/transactions/new`, `/wallets/new`,
 * `/wallets/<id>/edit`) are intercepted whenever a request carries a `Next-URL` header (Next.js's rewrite matches any
 * value). With a dialog open over a directly loaded dialog route (N over a reloaded `/wallets/<id>/edit`), a refresh
 * (`revalidatePath` in an action, `router.refresh()`) refetches the page behind at its own URL with the dialog's
 * `Next-URL`, which is that same URL: Next.js answered it with the intercepted dialog instead of the page, the
 * router could not fit it into the tree and fell back to a full load of the dialog's URL. A GET whose `Next-URL` is
 * its own path is that page itself, so the header is dropped and the page is rendered.
 */
function withoutNextUrl(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete("next-url");
  return NextResponse.next({ request: { headers } });
}

/** The size answer (see above) for a Server Action or form post, or null. */
function tooLarge(request: NextRequest): NextResponse | null {
  const header = request.headers.get("content-length");
  const length = header === null ? NaN : Number(header);
  if (!Number.isFinite(length)) return null;
  const isImport = request.nextUrl.pathname === "/data" && request.headers.has("next-action");
  if (length <= (isImport ? IMPORT_MAX_REQUEST_BYTES : ACTION_MAX_REQUEST_BYTES)) return null;
  return new NextResponse(isImport ? IMPORT_TOO_LARGE_MESSAGE : REQUEST_TOO_LARGE_MESSAGE, {
    status: 413,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}

/** A self-contained page (no app CSS reaches a proxy response): the Sand / Graphite background and text colours. */
function errorPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Request refused</title>
<style>body{font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#2b241f;background:#f4efe7}@media (prefers-color-scheme:dark){body{color:#ededef;background:#141518}}</style></head>
<body><h1>Request refused</h1><p>${HOST_MISMATCH_MESSAGE}</p></body></html>`;
}

export const config = {
  // Pages only: static files, images and the GET-only API routes never carry a Server Action.
  matcher: ["/((?!_next/static|_next/image|api/|favicon.ico).*)"],
};
