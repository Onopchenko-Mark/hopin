import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server for the production image (see Dockerfile)
  output: "standalone",
  poweredByHeader: false,
  // The Content-Security-Policy is set per page by the proxy, since it carries
  // a nonce. These apply to every response.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // For browsers without CSP frame-ancestors
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
  async redirects() {
    const to = (query: string) => `/home?account=${query}`;
    return [
      // The usual guesses at a sign-in address; sign-in is the home page
      { source: "/:path(signin|login)", destination: "/", permanent: false },
      // The account pages became a modal over the app (lib/accountModal.ts);
      // their old addresses open it on the same tab
      { source: "/account", destination: to("profile"), permanent: false },
      {
        source: "/account/trips/:id",
        destination: to("trips&trip=:id"),
        permanent: false,
      },
      {
        source: "/account/:tab(trips|appearance|donate)",
        destination: to(":tab"),
        permanent: false,
      },
    ];
  },
  reactCompiler: true,
  // next dev would otherwise write an AGENTS.md into the project on every
  // start, leaving an untracked file behind
  agentRules: false,
  experimental: { agentUpgrade: false },
  env: {
    // Next only inlines NEXT_PUBLIC_ vars that are set at build time; an unset
    // one would be read at runtime by the proxy and server rendering but
    // not by the browser bundle, so always inline the flag
    NEXT_PUBLIC_STRIPE_ENABLED:
      process.env.NEXT_PUBLIC_STRIPE_ENABLED ?? "false",
  },
};

export default nextConfig;
