import { NextResponse, NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { STRIPE_ENABLED } from "@/lib/flags";

const validateTokenServer = async (accessToken: string) => {
    try {
      const baseURL =
        typeof window === "undefined"
          ? process.env.SERVER_INTERNAL_URI || "http://backend:8080"
          : process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8080";

      const response = await fetch(`${baseURL}/api/auth/validate-token`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        return { valid: false, error: `HTTP ${response.status}` };
      }

      const result = await response.json();
      return { valid: result.valid, user: result.user };
    } catch (error) {
      console.error("Server token validation error:", error);
      return {
        valid: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }


// Checking subscription status directly from the backend
const checkSubscriptionStatus = async (
  userId: string,
  accessToken: string,
): Promise<string> => {
  try {
    const baseURL = process.env.SERVER_INTERNAL_URI || "http://backend:8080";
    const res = await fetch(
      `${baseURL}/api/users/${userId}/subscription-status`,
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

    // Check token's validity on the backend
    if (token?.accessToken) {
      try {
        const validationResult = await validateTokenServer(
          token.accessToken as string,
        );

        if (!validationResult.valid) {
          console.log(
            "Token invalid, redirecting to login:",
            validationResult.error,
          );
          const response = NextResponse.redirect(new URL("/", req.url));
          response.cookies.delete("next-auth.session-token");
          response.cookies.delete("next-auth.csrf-token");
          return response;
        }
      } catch (error) {
        console.error("Token validation failed in middleware:", error);
        // Continue without blocking the request if validation fails
      }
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
