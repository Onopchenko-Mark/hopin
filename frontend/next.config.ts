import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
