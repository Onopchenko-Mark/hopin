import NextAuth, { Account, Session, User } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { JWT } from "next-auth/jwt";
import { headers } from "next/headers";

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? "";
const BACKEND_URI = process.env.SERVER_INTERNAL_URI || "http://backend:8080";

// The backend limits failed sign-ins per client address, which behind a proxy
// (TRUST_PROXY) it takes from the last X-Forwarded-For entry. Sign-ins reach
// it from this server, so pass on the header the proxy in front of this
// server set (Next.js fills it in when there is none); otherwise every user
// would share this server's address and one limit. Without TRUST_PROXY, as in
// local development, the backend ignores the header.
const backendHeaders = async () => {
  const forwardedFor = (await headers()).get("x-forwarded-for");
  return {
    "Content-Type": "application/json",
    ...(forwardedFor && { "X-Forwarded-For": forwardedFor }),
  };
};

const authOptions = {
  // The backend token decides when a sign-in ends: after an hour for an
  // account, when the demo ends for a demo visitor, who has no password to
  // sign in again with. The middleware ends the session then.
  session: {
    strategy: "jwt" as const,
    maxAge: 24 * 60 * 60,
  },

  // A Google sign-in that fails or is cancelled comes back to the sign-in
  // card with ?error, instead of NextAuth's own unstyled pages
  pages: { signIn: "/", error: "/" },

  providers: [
    CredentialsProvider({
      credentials: {
        email: { label: "Email", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        try {
          const res = await fetch(`${BACKEND_URI}/api/auth/signin`, {
            method: "POST",
            headers: await backendHeaders(),
            body: JSON.stringify({
              email: credentials.email,
              password: credentials.password,
            }),
          });

          if (!res.ok) {
            const body = await res.json().catch(() => null);
            throw new Error(body?.error || "Failed to sign in");
          }

          const user = await res.json();
          return {
            id: user.id.toString(),
            email: credentials.email,
            accessToken: user.accessToken,
          };
        } catch (err) {
          console.error("Credentials login failed:", err);

          const e = err as { message?: string };
          throw new Error(e.message ?? "Something went wrong during login.");
        }
      },
    }),

    // A temporary demo visitor with a ready-made group
    CredentialsProvider({
      id: "demo",
      name: "Demo",
      credentials: {},
      async authorize() {
        const res = await fetch(`${BACKEND_URI}/api/auth/demo`, {
          method: "POST",
          headers: await backendHeaders(),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error || "Failed to start the demo");
        return { id: body.id, accessToken: body.accessToken };
      },
    }),

    // Google sign-in is optional; email and password work without it
    ...(GOOGLE_CLIENT_ID
      ? [
          GoogleProvider({
            clientId: GOOGLE_CLIENT_ID,
            clientSecret: GOOGLE_CLIENT_SECRET,
          }),
        ]
      : []),
  ],

  callbacks: {
    async signIn({ account }: { account?: Account }) {
      if (account?.provider === "google") {
        // The backend verifies Google's ID token and takes the email and
        // name from it, so it is the only thing sent
        if (!account.id_token) return false;
        try {
          const res = await fetch(`${BACKEND_URI}/api/auth/google`, {
            method: "POST",
            headers: await backendHeaders(),
            body: JSON.stringify({ idToken: account.id_token }),
          });

          if (!res.ok) throw new Error("Backend Google auth failed");

          const user = await res.json();

          // Store tokens in account object for jwt callback
          account.id = user.id.toString();
          account.accessToken = user.accessToken;
        } catch (err) {
          console.error("Google sign-in error:", err);
          return false;
        }
      }
      return true;
    },

    async jwt({
      token,
      user,
      account,
    }: {
      token: JWT;
      user?: User;
      account?: Account;
    }) {
      // On initial sign-in with a password or as a demo visitor
      if (user && account?.type === "credentials") {
        return {
          ...token,
          id: user.id,
          email: user.email || token.email,
          accessToken: user.accessToken,
        } as JWT;
      }

      // From GoogleProvider via signIn callback
      if (account?.provider === "google" && account.accessToken) {
        return {
          ...token,
          id: account.id,
          email: token.email, // Preserve email from profile
          accessToken: account.accessToken, // This should contain the backend token
        } as JWT;
      }

      // Return existing token for subsequent requests
      return token;
    },

    async session({ session, token }: { session: Session; token: JWT }) {
      // Ensure we have the required token data
      if (token.id && token.accessToken) {
        session.userId = token.id as string;
        session.accessToken = token.accessToken as string;
      } else {
        console.error("Missing token data:", {
          id: token.id,
          accessToken: !!token.accessToken,
        });
      }
      return session;
    },
  },
};

// @ts-expect-error - NextAuth types are inconsistent across versions
const handler = NextAuth(authOptions);
export { handler as GET, handler as POST };
