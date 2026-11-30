import { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { middleware } from "./middleware";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));
const flags = vi.hoisted(() => ({ STRIPE_ENABLED: false }));
vi.mock("@/lib/flags", () => flags);

// What the backend answers: validate-token, then subscription-status
let tokenStatus: number | "down";
let subscriptionStatus: string;
beforeEach(() => {
  tokenStatus = 200;
  subscriptionStatus = "active";
  flags.STRIPE_ENABLED = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/api/auth/validate-token")) {
        if (tokenStatus === "down") throw new TypeError("fetch failed");
        return new Response(null, { status: tokenStatus });
      }
      return Response.json({ subscriptionStatus });
    }),
  );
  vi.mocked(getToken).mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // A crash lets the request through too, which would pass every "served"
  // expectation for the wrong reason
  expect(console.error).not.toHaveBeenCalledWith(
    "Middleware error:",
    expect.anything(),
  );
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const signedIn = () =>
  vi.mocked(getToken).mockResolvedValue({ id: "u1", accessToken: "t" });

// Where the middleware sends a request for the path: the redirect target,
// or null when the page is served
const visit = async (path: string, cookie?: string) => {
  const req = new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });
  const res = await middleware(req);
  const location = res.headers.get("location");
  return { to: location && location.replace("http://localhost:3000", ""), res };
};
const target = async (path: string) => (await visit(path)).to;

describe("signed out", () => {
  test.each([
    ["/home", "/"],
    ["/group", "/"],
    ["/group/ABCD-EFGH", "/"],
    ["/account", "/"],
    ["/account/settings", "/"],
    ["/", null],
    ["/signup", null],
    // Only the path and what is below it, not every path with that prefix
    ["/groups", null],
    ["/homepage", null],
    ["/accounting", null],
  ])("%s goes to %s", async (path, to) => {
    expect(await target(path)).toBe(to);
  });
});

describe("signed in", () => {
  beforeEach(signedIn);

  test.each([
    ["/", "/home"],
    ["/signup", "/home"],
    ["/home", null],
    ["/group/ABCD-EFGH", null],
    ["/account", null],
  ])("%s goes to %s", async (path, to) => {
    expect(await target(path)).toBe(to);
  });

  test("a token the backend rejects ends the session", async () => {
    tokenStatus = 401;
    const cookies =
      "__Secure-next-auth.session-token.0=a; __Secure-next-auth.session-token.1=b; other=c";
    const { to, res } = await visit("/group/ABCD-EFGH", cookies);
    expect(to).toBe("/?expired=1");
    const cleared = res.cookies.getAll();
    expect(cleared.map((c) => c.name).sort()).toEqual([
      "__Secure-next-auth.session-token.0",
      "__Secure-next-auth.session-token.1",
    ]);
    expect(cleared.every((c) => c.maxAge === 0 && c.secure)).toBe(true);
    // The sign-in page clears it too, without redirecting to itself
    const home = await visit("/", cookies);
    expect(home.to).toBeNull();
    expect(home.res.cookies.getAll()).toHaveLength(2);
  });

  test.each([[429], [500], ["down" as const]])(
    "a backend answering %s does not sign the user out",
    async (status) => {
      tokenStatus = status;
      expect(await target("/group/ABCD-EFGH")).toBeNull();
    },
  );
});

describe("subscriptions", () => {
  test("without Stripe the subscribe page goes to the account page", async () => {
    signedIn();
    expect(await target("/account/subscribe")).toBe("/account");
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("subscription-status"),
      expect.anything(),
    );
  });

  test("with Stripe, the map is open to users without a subscription", async () => {
    flags.STRIPE_ENABLED = true;
    signedIn();
    subscriptionStatus = "inactive";
    expect(await target("/home")).toBeNull();
    expect(await target("/group/ABCD-EFGH")).toBeNull();
    expect(await target("/account/subscribe")).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining("subscription-status"),
      expect.anything(),
    );
  });
});
