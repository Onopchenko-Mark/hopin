import { NextResponse, NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { STRIPE_ENABLED } from "@/lib/flags";

const BACKEND_URI = process.env.SERVER_INTERNAL_URI || "http://backend:8080";

// "invalid" only when the backend rejects the token itself (401). An outage
// or a rate limit says nothing about the token, so those let the user through.
const checkToken = async (accessToken: string) => {
  try {
    const response = await fetch(`${BACKEND_URI}/api/auth/validate-token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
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
export async function middleware(req: NextRequest) {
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
    // The map is free for everyone; only some features need a subscription,
    // and the backend checks those itself
    const requiresAuth = ["/home", "/group", "/account"].some(under);

    // Without Stripe there is nothing to subscribe to
    if (!STRIPE_ENABLED && under("/account/subscribe")) {
      return NextResponse.redirect(new URL("/account", req.url));
    }

    // Not logged in and trying to access non-public routes
    if (!token && requiresAuth) {
      return NextResponse.redirect(new URL("/", req.url));
    }

    // The backend token can expire or be revoked while the session lives on.
    // There is no refresh, so end the session and say why on the sign-in
    // page. Only protected pages redirect, so "/" never redirects to itself.
    if (
      token?.accessToken &&
      (await checkToken(token.accessToken as string)) === "invalid"
    ) {
      return clearSession(
        req,
        requiresAuth
          ? NextResponse.redirect(new URL("/?expired=1", req.url))
          : next(),
      );
    }

    // Logged in users trying to visit public pages
    if (token && isPublic) {
      return NextResponse.redirect(new URL("/home", req.url));
    }

    return next();
  } catch (error) {
    console.error("Middleware error:", error);
    // If middleware fails, let the request through to avoid breaking the app
    return next();
  }
};

// Pages only: static files and images (any path with a dot) need no session
// check and no policy
export const config = {
  matcher: ["/((?!api|_next/static|_next/image|.*\\..*).*)"],
};
