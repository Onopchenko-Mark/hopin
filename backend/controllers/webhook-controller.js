import { stripe } from "../lib/stripe.js";
import redisClient from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { broadcastUserUpdate } from "../lib/groups.js";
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

// Answers 2xx for every event that was applied or can never be, so Stripe
// stops sending it, and 500 only for failures worth a retry, such as the
// database being unreachable.
export async function handleWebhook(req, res) {
  const event = verifyWebhookSignature(req, res);
  if (!event) return; // Abort early if invalid

  const redisKey = `stripe:event:${event.id}`;
  const isNew = await redisClient.set(redisKey, "pending", {
    NX: true,
    EX: PENDING_TTL,
  });
  if (!isNew) {
    // Only an event already applied is acknowledged. One still being
    // handled, or whose marker vanished (a failed attempt cleared it, or it
    // expired), is sent back so Stripe tries again.
    if ((await redisClient.get(redisKey)) === "done") {
      return res.json({ received: true, duplicate: true });
    }
    return res.status(409).json({ error: "Event is being processed" });
  }

  try {
    await handleEvent(event);
    logger.info(
      { eventId: event.id, type: event.type },
      "Stripe webhook handled",
    );
  } catch (error) {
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
  await redisClient.set(redisKey, "done", { EX: DONE_TTL });
  return res.json({ stripeEvent: event.id, received: true });
}

async function handleEvent(event) {
  switch (event.type) {
    // A card payment is paid when its checkout completes; a delayed method,
    // such as a bank debit, when its payment succeeds later
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return recordDonation(event.data.object);
    default:
      // checkout.session.expired among them: an abandoned checkout created
      // nothing, so there is nothing to undo
      logger.debug({ type: event.type }, "Unhandled Stripe webhook event");
  }
}

// Stores a paid donation once (the session id is unique, so a replayed or
// second event for it changes nothing) and makes the donor a supporter for
// good. A donor who has since deleted their account is still recorded.
async function recordDonation(session) {
  // Only checkouts this app opened carry the donor's id; any other payment
  // on the same Stripe account is not a donation to HopIn
  const userId = session.metadata?.userId;
  if (
    !userId ||
    session.mode !== "payment" ||
    session.payment_status !== "paid"
  ) {
    logger.info(
      { sessionId: session.id, status: session.payment_status },
      "Stripe checkout is not a paid donation (yet), nothing recorded",
    );
    return;
  }
  const supporter = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    await tx.donation.createMany({
      data: {
        stripeSessionId: session.id,
        amount: session.amount_total,
        currency: session.currency,
        userId: user?.id ?? null,
      },
      skipDuplicates: true,
    });
    if (!user) return null;
    const { count } = await tx.user.updateMany({
      where: { id: user.id, isSupporter: false },
      data: { isSupporter: true },
    });
    return count > 0 ? user.id : null;
  });
  // The crown appears for the rest of their group right away
  if (supporter) await broadcastUserUpdate(supporter, "supporterUpdate");
}
