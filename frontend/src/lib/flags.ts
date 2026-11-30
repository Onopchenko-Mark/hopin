// NEXT_PUBLIC_ values are inlined by `next build`, so this must be set at build time
export const STRIPE_ENABLED = process.env.NEXT_PUBLIC_STRIPE_ENABLED === "true";
