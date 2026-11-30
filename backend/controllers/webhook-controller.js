import { stripe } from "../lib/stripe.js";
import redisClient from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { ENDED_STATUSES, PAID_STATUSES } from "../lib/entitlements.js";
import { logger } from "../lib/logger.js";

const webhookSecret = process.env.STRIPE_WEBHOOK_SIGNING_SECRET;

// An event being handled is marked for a minute, a handled one for longer
// than Stripe keeps retrying (three days)
const PENDING_TTL = 60;
const DONE_TTL = 60 * 60 * 24 * 7;

// Verify the signature sent by stripe
function verifyWebhookSignature(req, res) {
  const signature = req.headers["stripe-signature"];
  try {
    return stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
  } catch (error) {
    logger.warn(
      { err: error.message },
      "Stripe webhook signature verification failed",
    );
    res.status(400).json({ error: "Invalid signature" });
    return null;
  }
}

// Answers 2xx for every event that was applied or can never be (unknown
// user, a subscription Stripe no longer knows), so Stripe stops sending it,
// and 500 only for failures worth a retry, such as the database or Stripe
// being unreachable.
export async function handleWebhook(req, res) {
  const event = verifyWebhookSignature(req, res);
  if (!event) return; // Abort early if invalid

  const redisKey = `stripe:event:${event.id}`;
  const isNew = await redisClient.set(redisKey, "pending", {
    NX: true,
    EX: PENDING_TTL,
  });
  if (!isNew) {
    // Still being handled: ask Stripe to try again later, in case it fails
    if ((await redisClient.get(redisKey)) === "pending") {
      return res.status(409).json({ error: "Event is being processed" });
    }
    return res.json({ received: true, duplicate: true });
  }

  try {
    await handleEvent(event);
    logger.info(
      { eventId: event.id, type: event.type },
      "Stripe webhook handled",
    );
  } catch (error) {
    // Stripe answered 4xx: the object is gone or was never ours
    if (error?.type !== "StripeInvalidRequestError") {
      logger.error(
        { err: error, eventId: event.id, type: event.type },
        "Stripe webhook event failed",
      );
      await redisClient.del(redisKey);
      return res.status(500).json({
        stripeEvent: event.id,
        received: false,
        error: "Failed to process a webhook event",
      });
    }
    logger.warn(
      { err: error.message, eventId: event.id, type: event.type },
      "Stripe webhook event ignored",
    );
  }
  await redisClient.set(redisKey, "done", { EX: DONE_TTL });
  return res.json({ stripeEvent: event.id, received: true });
}

async function handleEvent(event) {
  const object = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
      if (object.mode !== "subscription") return;
      return syncSubscription(object.metadata?.userId, object.subscription);
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return syncSubscription(object.metadata?.userId, object.id);
    case "invoice.payment_succeeded":
    case "invoice.payment_failed": {
      const details = object.parent?.subscription_details;
      return syncSubscription(details?.metadata?.userId, details?.subscription);
    }
    case "customer.deleted":
      await prisma.subscription.deleteMany({
        where: { customerId: object.id },
      });
      return;
    default:
      // checkout.session.expired among them: an abandoned checkout created
      // nothing, so there is nothing to undo
      logger.debug({ type: event.type }, "Unhandled Stripe webhook event");
  }
}

const ignore = (reason, details) =>
  logger.warn(details, `Stripe webhook event ignored: ${reason}`);

// Every subscription event is handled the same way: whatever the event says,
// read the subscription's current state from Stripe and store that. A lock
// per user is held while Stripe is read, so syncs for one user run one after
// another and the last one stores the newest state: events that arrive late
// or out of order cannot roll it back. It is an advisory lock, so it does not
// hold up other writes to the user's row.
async function syncSubscription(userId, subscriptionId) {
  if (!userId || !subscriptionId) {
    return ignore("no user or subscription id", { userId, subscriptionId });
  }
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!user) return ignore("unknown user", { userId, subscriptionId });

      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      if (subscription.metadata?.userId !== userId) {
        return ignore("subscription of another user", {
          userId,
          subscriptionId,
        });
      }
      const item = subscription.items.data[0];
      const plan = await tx.plan.findUnique({
        where: { planId: item.price.id },
      });
      if (!plan) {
        return ignore("unknown price", {
          subscriptionId,
          price: item.price.id,
        });
      }

      // A late event about a user's previous subscription must not replace
      // the one they pay for now
      const stored = await tx.subscription.findUnique({ where: { userId } });
      // Nor may one that ended bring back a row that is gone, such as that of
      // a customer deleted in Stripe, whose id a new checkout would reuse
      if (!stored && ENDED_STATUSES.includes(subscription.status)) {
        return ignore("ended subscription", { userId, subscriptionId });
      }
      if (
        stored?.subscriptionId &&
        stored.subscriptionId !== subscription.id &&
        PAID_STATUSES.includes(stored.status) &&
        !PAID_STATUSES.includes(subscription.status)
      ) {
        return ignore("superseded subscription", { userId, subscriptionId });
      }

      const data = {
        customerId: subscription.customer,
        subscriptionId: subscription.id,
        planId: plan.id,
        status: subscription.status,
        startDate: new Date(item.current_period_start * 1000),
        endDate: new Date(item.current_period_end * 1000),
      };
      await tx.subscription.upsert({
        where: { userId },
        update: data,
        create: { ...data, userId },
      });
    },
    // Includes the round trip to Stripe
    { timeout: 20_000 },
  );
}
