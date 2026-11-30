import { prisma } from "../lib/prisma.js";
import { stripe } from "../lib/stripe.js";
import { ENDED_STATUSES } from "../lib/entitlements.js";
import {
  checkRateLimit,
  consumeFailedAttempts,
  resetFailAttempts,
} from "../middleware/rate-limit.js";
import { logger } from "../lib/logger.js";

const intervalToLabel = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  year: "Yearly",
};

// Create checkout session for subscription
export async function checkoutSubscription(req, res) {
  try {
    const userId = req.user.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { subscription: true },
    });

    if (!user || !user.email) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found or no email" });
    }

    // A second subscription would leave the first one billing, even one
    // whose payment failed: that one is fixed in the portal
    const status = user.subscription?.status;
    if (status && !ENDED_STATUSES.includes(status)) {
      if (await checkRateLimit(req, res)) return;
      return res.status(409).json({ error: "User already has a subscription" });
    }

    const { plan } = req.body;
    const existingPlan = await prisma.plan.findUnique({
      where: { name: plan },
    });

    if (!existingPlan) {
      if (await checkRateLimit(req, res)) return;
      return res.status(400).json({ error: "Invalid plan" });
    }

    const priceId = existingPlan.planId;
    if (!priceId) {
      if (await checkRateLimit(req, res)) return;
      return res.status(400).json({ error: "Invalid subscription plan" });
    }

    const session = await stripe.checkout.sessions.create(
      {
        metadata: {
          action: "subscription",
          userId,
        },
        // A returning subscriber keeps their Stripe customer
        ...(user.subscription?.customerId
          ? { customer: user.subscription.customerId }
          : { customer_email: user.email }),
        mode: "subscription",
        line_items: [
          {
            price: priceId,
            quantity: 1,
          },
        ],
        subscription_data: { metadata: { userId } },
        // The webhook may land after the user is back, so this page waits
        // for it
        success_url: `${process.env.CLIENT_URI}/account/subscribe?checkout=success`,
        cancel_url: `${process.env.CLIENT_URI}/account/subscribe`,
      },
      {
        idempotencyKey: `checkout_${userId}_${Date.now()}`,
      },
    );

    await resetFailAttempts(req);

    res.json({
      id: session.id,
      userId: userId,
      url: session.url,
    });
  } catch (error) {
    logger.error({ err: error }, "Error creating checkout session");
    await consumeFailedAttempts(req);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to create checkout session" });
    }
  }
}

// Create customer portal session
export async function createPortalSession(req, res) {
  const userId = req.user.id;
  const returnUrl = `${process.env.CLIENT_URI}/account`;

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        subscription: {
          select: {
            customerId: true,
          },
        },
      },
    });

    if (!user) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }

    const customerId = user?.subscription?.customerId;
    const stripeCustomer = customerId
      ? await stripe.customers.retrieve(customerId)
      : null;

    if (!customerId || !stripeCustomer) {
      if (await checkRateLimit(req, res)) return;
      return res
        .status(409)
        .json({ error: "User does not have a Stripe customerId" });
    }

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });

    await resetFailAttempts(req);

    res.json({
      id: portalSession.id,
      customer: portalSession.customer,
      url: portalSession.url,
    });
  } catch (error) {
    await consumeFailedAttempts(req);
    logger.error({ err: error }, "Error creating portal session");
    res.status(500).json({ error: "Failed to create portal session" });
  }
}

// Get subscription details
export async function getSubscriptionDetail(req, res) {
  try {
    const userId = req.user.id;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { subscription: { include: { plan: true } } },
    });

    if (!user) {
      await consumeFailedAttempts(req);
      return res.status(404).json({ error: "User not found" });
    }

    const subscription = user.subscription;

    if (!subscription) {
      return res.status(200).json({
        subscription: null,
        message: "User does not have a subscription",
      });
    }

    const subscriptionData = await stripe.subscriptions.retrieve(
      subscription.subscriptionId,
    );

    if (subscriptionData.metadata?.userId !== user.id) {
      if (await checkRateLimit(req, res)) return;
      return res
        .status(403)
        .json({ error: "Unauthorized access to subscription data" });
    }

    const { price, current_period_end } = subscriptionData.items.data[0];
    await resetFailAttempts(req);

    res.json({
      id: subscriptionData.id,
      customerId: subscriptionData.customer,
      name: subscription.plan?.name || "unknown",
      amount: ((price.unit_amount ?? 0) / 100).toFixed(2),
      interval: intervalToLabel[price.recurring?.interval] || "unknown",
      nextBillingDate: new Date(current_period_end * 1000),
      startDate: new Date(subscriptionData.start_date * 1000),
      status: subscriptionData.status,
    });
  } catch (error) {
    await consumeFailedAttempts(req);
    logger.error({ err: error }, "Error getting subscription data");
    return res.status(500).json({ error: "Error getting subscription data" });
  }
}
