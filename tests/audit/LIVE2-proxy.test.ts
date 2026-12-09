// Audit LIVE2-1: the Add dialog over a directly loaded dialog route (/wallets/new, /wallets/<id>/edit). The browser
// proof is e2e/entries.spec.ts; this pins the proxy rule it rests on.
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";

const get = (path: string, nextUrl?: string) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers: nextUrl === undefined ? {} : { "next-url": nextUrl, rsc: "1" } }));

/** The request headers the proxy forwards, when it overrides them (Next's `x-middleware-override-headers`). */
const forwarded = (res: Response) => res.headers.get("x-middleware-override-headers")?.split(",") ?? null;

describe("LIVE2: a page is never intercepted over itself", () => {
  it("LIVE2-1: a GET whose Next-URL is its own path goes on without that header", () => {
    for (const path of ["/wallets/19/edit", "/wallets/new", "/transactions/new"]) {
      const res = get(`${path}?_rsc=abc`, path);
      expect(res.headers.get("x-middleware-next")).toBe("1");
      expect(forwarded(res)).toContain("rsc");
      expect(forwarded(res)).not.toContain("next-url");
    }
  });

  it("LIVE2-1: a GET from another page keeps Next-URL (the dialog still opens over that page), and one without it is untouched", () => {
    expect(forwarded(get("/transactions/new", "/wallets/19/edit"))).toBeNull();
    expect(forwarded(get("/wallets/19/edit", "/wallets"))).toBeNull();
    expect(forwarded(get("/wallets/19/edit"))).toBeNull();
  });
});
