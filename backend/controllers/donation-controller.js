import { STRIPE_TEST_MODE, stripe } from "../lib/stripe.js";
import { checkRateLimit } from "../middleware/rate-limit.js";
import { logger } from "../lib/logger.js";

// The amounts a donation may be, in cents. Checkout builds its line item from
// the amount, so nothing needs to be set up in Stripe beforehand.
export const DONATION_AMOUNTS = [300, 500, 1000];
export const DONATION_CURRENCY = "cad";

export function getDonationOptions(req, res) {
  res.json({
    amounts: DONATION_AMOUNTS,
    currency: DONATION_CURRENCY,
    testMode: STRIPE_TEST_MODE,
  });
}

// Opens a Stripe Checkout for a one-time donation of the amount the route
// has validated. The webhook records it once Stripe reports it paid. Stripe
// sends the donor back to returnTo (validated too) with the donate tab open.
// Every checkout counts toward the route's rate limit, not only failures:
// each one is a Stripe API call.
export async function createDonationCheckout(req, res) {
  // A demo is deleted within a day and cannot be signed in to again, so it
  // may only donate in test mode, where no real money moves
  if (req.user.demo && !STRIPE_TEST_MODE) {
    return res
      .status(403)
      .json({ error: "A demo account cannot make a real donation" });
  }
  const userId = req.user.id;
  const returnUrl = `${process.env.CLIENT_URI}${req.body.returnTo}?account=donate&donation=`;
  try {
    if (await checkRateLimit(req, res)) return;
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      submit_type: "donate",
      client_reference_id: userId,
      metadata: { userId },
      // A guest payment: no Stripe customer is created for a card payment
      customer_creation: "if_required",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: DONATION_CURRENCY,
            unit_amount: req.body.amount,
            product_data: {
              name: "Donation to HopIn",
              description:
                "Adds a supporter crown next to your name. It unlocks no features.",
            },
          },
        },
      ],
      success_url: `${returnUrl}success`,
      cancel_url: `${returnUrl}canceled`,
    });
    res.json({ url: session.url });
  } catch (error) {
    logger.error({ err: error }, "Error creating donation checkout");
    res.status(500).json({ error: "Failed to start the donation" });
  }
}
