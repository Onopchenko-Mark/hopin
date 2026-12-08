import { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, proxy } from "./proxy";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));

// What the backend answers to validate-token, the only call made. "hang"
// never answers: the request fails only when its signal aborts, as with a
// real fetch.
let tokenStatus: number | "down" | "hang";
beforeEach(() => {
  tokenStatus = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toMatch(/\/api\/auth\/validate-token$/);
      expect(init.signal).toBeInstanceOf(AbortSignal);
      if (tokenStatus === "down") throw new TypeError("fetch failed");
      if (tokenStatus === "hang") {
        return new Promise<Response>((_, reject) =>
          init.signal!.addEventListener("abort", () =>
            reject(init.signal!.reason),
          ),
        );
      }
      return new Response(null, { status: tokenStatus });
    }),
  );
  vi.mocked(getToken).mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  // A crash lets the request through too, which would pass every "served"
  // expectation for the wrong reason
  expect(console.error).not.toHaveBeenCalledWith(
    "Proxy error:",
    expect.anything(),
  );
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const signedIn = () =>
  vi.mocked(getToken).mockResolvedValue({ id: "u1", accessToken: "t" });

// Where the proxy sends a request for the path: the redirect target,
// or null when the page is served
const visit = async (path: string, cookie?: string) => {
  const req = new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });
  const res = await proxy(req);
  const location = res.headers.get("location");
  return { to: location && location.replace("http://localhost:3000", ""), res };
};
const target = async (path: string) => (await visit(path)).to;

describe("signed out", () => {
  test.each([
    ["/home", "/"],
    ["/group", "/"],
    ["/group/ABCD-EFGH", "/"],
    ["/", null],
    ["/signup", null],
    ["/privacy", null],
    // A dotted id is still a protected page
    ["/group/ABCD.EFGH", "/"],
    // Only the path and what is below it, not every path with that prefix
    ["/groups", null],
    ["/homepage", null],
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
    ["/privacy", null],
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

  test("an ended demo is told so, not asked to sign in again", async () => {
    const demo = `h.${Buffer.from('{"demo":true}').toString("base64url")}.s`;
    vi.mocked(getToken).mockResolvedValue({ id: "v", accessToken: demo });
    tokenStatus = 401;
    expect(await target("/group/ABCD-EFGH")).toBe("/?expired=demo");
  });

  test("the token check carries the client address", async () => {
    await proxy(
      new NextRequest("http://localhost:3000/home", {
        headers: { "x-forwarded-for": "203.0.113.7" },
      }),
    );
    const init = vi.mocked(fetch).mock.calls[0][1]!;
    expect(init.headers).toMatchObject({ "X-Forwarded-For": "203.0.113.7" });
  });

  test.each([[429], [500], ["down" as const]])(
    "a backend answering %s does not sign the user out",
    async (status) => {
      tokenStatus = status;
      expect(await target("/group/ABCD-EFGH")).toBeNull();
    },
  );

  // Otherwise every page would wait minutes for a hung backend
  test.each([
    ["/group/ABCD-EFGH", null],
    ["/privacy", null],
    ["/", "/home"],
  ])("a backend that does not answer: %s goes to %s", async (path, to) => {
    tokenStatus = "hang";
    const timer = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(timer.signal);
    const visited = visit(path);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    timer.abort(new DOMException("timed out", "TimeoutError"));
    const { to: went, res } = await visited;
    expect(timeout).toHaveBeenCalledWith(2000);
    expect(went).toBe(to);
    expect(res.cookies.getAll()).toEqual([]);
  });
});

describe("scope", () => {
  test.each([
    ["/", true],
    ["/home", true],
    ["/group/ABCD-EFGH", true],
    // A dot in a page path does not make it a file
    ["/group/ABCD.EFGH", true],
    ["/home/a.b", true],
    ["/group/x.png", true],
    ["/apiary", true],
    // Files and images never cost a backend call
    ["/car.svg", false],
    ["/favicon.ico", false],
    ["/icon.svg", false],
    ["/apple-icon.png", false],
    ["/api", false],
    ["/_next/static/chunks/main.js", false],
    ["/_next/image?url=%2Fcar.svg&w=32&q=75", false],
    ["/api/auth/session", false],
  ])("%s runs the proxy: %s", (path, runs) => {
    const url = `http://localhost:3000${path}`;
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(runs);
  });
});

describe("content security policy", () => {
  test("each page gets a fresh nonce that Next.js can read", async () => {
    signedIn();
    const policies: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { res } = await visit("/home");
      const csp = res.headers.get("content-security-policy")!;
      // NextResponse.next passes the request headers on in this form
      expect(
        res.headers.get("x-middleware-request-content-security-policy"),
      ).toBe(csp);
      expect(csp).toMatch(
        /script-src 'self' 'nonce-[\w+/=]+' 'strict-dynamic'/,
      );
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      policies.push(csp);
    }
    expect(policies[0]).not.toBe(policies[1]);
  });
});
