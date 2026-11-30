import Stripe from "stripe";

// Stripe is opt-in: without STRIPE_ENABLED=true the SDK is never created and
// the subscription and webhook routes are not mounted.
export const STRIPE_ENABLED = process.env.STRIPE_ENABLED === "true";

if (STRIPE_ENABLED) {
  const missing = ["STRIPE_SKEY", "STRIPE_WEBHOOK_SIGNING_SECRET"].filter(
    (name) => !process.env[name],
  );
  if (missing.length) {
    throw new Error(`STRIPE_ENABLED=true requires ${missing.join(", ")}`);
  }
}

export const stripe = STRIPE_ENABLED
  ? new Stripe(process.env.STRIPE_SKEY)
  : null;
