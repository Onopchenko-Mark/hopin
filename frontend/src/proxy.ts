import { NextResponse, NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { expiredUrl } from "@/lib/expiredUrl";

const BACKEND_URI = process.env.SERVER_INTERNAL_URI || "http://backend:8080";
// A backend that has not answered by then counts as down
const TOKEN_CHECK_TIMEOUT_MS = 2000;

// "invalid" only when the backend rejects the token itself (401). An outage,
// a backend that does not answer in time, or a rate limit says nothing about
// the token, so those let the user through. The backend limits API requests
// per client address, so pass on X-Forwarded-For as the NextAuth route does;
// otherwise every page view would share this server's address and one limit.
const checkToken = async (req: NextRequest, accessToken: string) => {
  const forwardedFor = req.headers.get("x-forwarded-for");
  try {
    const response = await fetch(`${BACKEND_URI}/api/auth/validate-token`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(forwardedFor && { "X-Forwarded-For": forwardedFor }),
      },
      signal: AbortSignal.timeout(TOKEN_CHECK_TIMEOUT_MS),
    });
    return response.status === 401 ? "invalid" : "unknown";
  } catch (error) {
    console.error("Token validation error:", error);
    return "unknown";
  }
};

// Deletes every NextAuth cookie the request carried. Over https their names
// start with __Secure- (__Host- for the CSRF token), and a browser ignores a
// deletion of such a cookie unless it is marked Secure. A large session
// cookie is also split into .0, .1, ... chunks.
const clearSession = (req: NextRequest, res: NextResponse) => {
  for (const { name } of req.cookies.getAll()) {
    if (/^(__Secure-|__Host-)?next-auth\./.test(name)) {
      res.cookies.set(name, "", {
        path: "/",
        maxAge: 0,
        secure: name.startsWith("__"),
      });
    }
  }
  return res;
};

// The API's origin, for requests, avatars and the Socket.IO websocket
const API = new URL(
  process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8080",
).origin;

export const contentSecurityPolicy = (nonce: string) =>
  [
    "default-src 'self'",
    // Next.js puts the nonce on its own scripts, and 'strict-dynamic' trusts
    // the chunks they load. The development server also needs eval.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${
      process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"
    }`,
    // React, Mapbox and the toasts set inline styles
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${API}`,
    "font-src 'self'",
    // Mapbox styles, tiles, places and directions, and its telemetry
    `connect-src 'self' ${API} ${API.replace(/^http/, "ws")} https://api.mapbox.com https://*.tiles.mapbox.com https://events.mapbox.com`,
    // Mapbox runs its worker from a blob: URL
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

// Every page gets a fresh nonce. Next.js reads it from the request's
// policy header and puts it on the scripts it renders.
export async function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = contentSecurityPolicy(nonce);
  const headers = new Headers(req.headers);
  headers.set("Content-Security-Policy", csp);

  const res = await route(req, () =>
    NextResponse.next({ request: { headers } }),
  );
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

const route = async (req: NextRequest, next: () => NextResponse) => {
  const { pathname } = req.nextUrl;

  try {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });

    // Match a path and everything below it, but not "/groupX" for "/group"
    const under = (p: string) => pathname === p || pathname.startsWith(p + "/");
    const isPublic = ["/", "/signup"].includes(pathname); // Also blocked for already signed in users
    const requiresAuth = ["/home", "/group"].some(under);

    // Not logged in and trying to access non-public routes
    if (!token && requiresAuth) {
      return NextResponse.redirect(new URL("/", req.url));
    }

    // The backend token can expire or be revoked while the session lives on.
    // There is no refresh, so end the session and say why on the sign-in
    // page. Only protected pages redirect, so "/" never redirects to itself.
    if (
      token?.accessToken &&
      (await checkToken(req, token.accessToken as string)) === "invalid"
    ) {
      return clearSession(
        req,
        requiresAuth
          ? NextResponse.redirect(
              new URL(expiredUrl(token.accessToken as string), req.url),
            )
          : next(),
      );
    }

    // Logged in users trying to visit public pages
    if (token && isPublic) {
      return NextResponse.redirect(new URL("/home", req.url));
    }

    return next();
  } catch (error) {
    console.error("Proxy error:", error);
    // If the proxy fails, let the request through to avoid breaking the app
    return next();
  }
};

// Pages only. Skips Next.js assets, the API (NextAuth) and root-level static
// files (public/ and app/ metadata such as /favicon.ico), which need no
// session check and no policy. A dot deeper down, as in /group/ABCD.EFGH, is
// still a page; a file in a public/ subfolder would only cost a token check.
export const config = {
  matcher: [
    "/((?!api(?:/|$)|_next/static/|_next/image|[^/]+\\.(?:ico|png|svg|jpg|jpeg|gif|webp|txt|xml|webmanifest)$).*)",
  ],
};
