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

// Checking subscription status directly from the backend
const checkSubscriptionStatus = async (
  userId: string,
  accessToken: string,
): Promise<string> => {
  try {
    const res = await fetch(
      `${BACKEND_URI}/api/users/${userId}/subscription-status`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );

    if (!res.ok) {
      console.error("Failed to fetch subscription status:", res.statusText);
      return "unknown";
    }

    const data = await res.json();
    return data.subscriptionStatus ?? "unknown";
  } catch (error) {
    console.error(
      "Error checking subscription status from the middleware:",
      error,
    );
    return "unknown";
  }
};

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  try {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });

    // Match a path and everything below it, but not "/groupX" for "/group"
    const under = (p: string) => pathname === p || pathname.startsWith(p + "/");
    const isPublic = ["/", "/signup"].includes(pathname); // Also blocked for already signed in users
    const requiresSubscription = ["/home", "/group"].some(under);
    const requiresAuth = ["/account"].some(under);

    // Without Stripe there is nothing to subscribe to
    if (!STRIPE_ENABLED && under("/account/subscribe")) {
      return NextResponse.redirect(new URL("/account", req.url));
    }

    // Not logged in and trying to access non-public routes
    if (!token && (requiresSubscription || requiresAuth)) {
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
        requiresSubscription || requiresAuth
          ? NextResponse.redirect(new URL("/?expired=1", req.url))
          : NextResponse.next(),
      );
    }

    // Logged in users trying to visit public pages
    if (token && isPublic) {
      return NextResponse.redirect(new URL("/home", req.url));
    }

    // Not subscribed and trying to access subscription-only routes
    if (STRIPE_ENABLED && token && requiresSubscription) {
      try {
        const subscriptionStatus = await checkSubscriptionStatus(
          token.id as string,
          token.accessToken as string,
        );
        if (subscriptionStatus !== "active") {
          return NextResponse.redirect(new URL("/account/subscribe", req.url));
        }
      } catch (error) {
        console.error("Subscription check failed in middleware:", error);
        // Continue without blocking the request if subscription check fails
      }
    }

    return NextResponse.next();
  } catch (error) {
    console.error("Middleware error:", error);
    // If middleware fails, let the request through to avoid breaking the app
    return NextResponse.next();
  }
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
