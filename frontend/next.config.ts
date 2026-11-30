import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server for the production image (see Dockerfile)
  output: "standalone",
  poweredByHeader: false,
  // The Content-Security-Policy is set per page by the middleware, since it
  // carries a nonce. These apply to every response.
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
  experimental: {
    reactCompiler: true,
  },
  env: {
    // Next only inlines NEXT_PUBLIC_ vars that are set at build time; an unset
    // one would be read at runtime by the middleware and server rendering but
    // not by the browser bundle, so always inline the flag
    NEXT_PUBLIC_STRIPE_ENABLED:
      process.env.NEXT_PUBLIC_STRIPE_ENABLED ?? "false",
  },
};

export default nextConfig;
