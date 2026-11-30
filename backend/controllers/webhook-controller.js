import { stripe } from "../lib/stripe.js";
import redisClient from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";

const webhookSecret = process.env.STRIPE_WEBHOOK_SIGNING_SECRET;

// Verify the signature sent by stripe
function verifyWebhookSignature(req, res) {
  const signature = req.headers["stripe-signature"];
  const rawBody = req.body;
  try {
    const event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    );
    return event;
  } catch {
    logger.warn("Stripe webhook signature verification failed");
    res.status(400).json({ error: "Invalid signature" });
    return null;
  }
}

export async function handleWebhook(req, res) {
  const event = verifyWebhookSignature(req, res);
  if (!event) return; // Abort early if invalid

  // Store received stripe events
  const redisKey = `stripe:event:${event.id}:${event.type}:${event.data.object.id}`;
  const newEvent = await redisClient.set(redisKey, "pending", {
    NX: true,
    EX: 60 * 60 * 24,
  });

  if (!newEvent) {
    return res.json({ received: true, duplicate: true });
  }

  try {
    await handleEvent(event);
    await redisClient.set(redisKey, "done");
    logger.info(
      { eventId: event.id, type: event.type },
      "Stripe webhook handled",
    );
    return res.json({
      stripeEvent: event.id,
      received: true,
    });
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
}

async function handleEvent(event) {
  switch (event.type) {
    case "checkout.session.completed":
      await handleCheckoutCompleted(event);
      break;
    case "checkout.session.expired":
      await handleCheckoutExpired(event);
      break;
    case "customer.subscription.updated":
      await handleSubscriptionUpdated(event);
      break;
    case "customer.subscription.deleted":
      await handleSubscriptionDeleted(event);
      break;
    case "invoice.payment_succeeded":
      await handleInvoicePaymentSucceded(event);
      break;
    case "invoice.payment_failed":
      await handleInvoicePaymentFailed(event);
      break;
    case "customer.deleted":
      await handleCustomerDeleted(event);
      break;
    default:
      logger.debug({ type: event.type }, "Unhandled Stripe webhook event");
  }
}

/****************** Subscription Handlers  ***************/

// Checkout is completed when Stripe has registered a user
// for a subscription
async function handleCheckoutCompleted(event) {
  const session = event.data.object;

  if (session.metadata?.action !== "subscription") return; // Not an error

  // Retrieve userId
  const userId = session.metadata?.userId;
  if (!userId) {
    throw new Error("UserId unavailable");
  }

  // Check userId is valid in our db
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new Error("User not found");
  }

  // Get subscription detail
  const subscription = await stripe.subscriptions.retrieve(
    session.subscription,
  );

  if (subscription) {
    const newPlan = subscription.items.data[0].plan || null;
    const existingPlan = await prisma.plan.findUnique({
      where: { planId: newPlan?.id },
    });

    // Compare with the plan defined in db
    const validPlan =
      newPlan.id === existingPlan.planId &&
      newPlan.nickname === existingPlan.name;

    if (!newPlan || !validPlan) {
      throw new Error("Plan is invalid");
    }

    // Subscription data to store
    const subscriptionItem = subscription.items.data[0];
    const subscriptionData = {
      customerId: subscription.customer,
      subscriptionId: subscription.id,
      startDate: new Date(subscriptionItem.current_period_start * 1000),
      endDate: new Date(subscriptionItem.current_period_end * 1000),
      status: subscription.status,
    };

    await prisma.subscription.upsert({
      where: { userId },
      update: {
        ...subscriptionData,
        plan: { connect: { id: existingPlan.id } },
      },
      create: {
        ...subscriptionData,
        user: { connect: { id: userId } },
        plan: { connect: { id: existingPlan.id } },
      },
    });
  }
}

// Checkout is expired when payment processes did not go
// through fully
async function handleCheckoutExpired(event) {
  const session = event.data.object;

  // Retrieve userId
  const userId = session.metadata?.userId;
  if (!userId) {
    throw new Error("UserId unavailable");
  }

  // Check userId is valid in our db
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new Error("User not found");
  }

  const subscription = await stripe.subscriptions.retrieve(
    session.subscription,
  );
  if (!subscription) {
    throw Error("No subscription data available");
  }

  const newPlan = subscription.items.data[0].plan || null;
  const existingPlan = await prisma.plan.findUnique({
    where: { planId: newPlan?.id },
  });

  // Compare with the plan defined in db
  const validPlan =
    newPlan.id === existingPlan.planId &&
    newPlan.nickname === existingPlan.name;

  if (!newPlan || !validPlan) {
    throw new Error("Plan is invalid");
  }

  // Subscription data to store
  const subscriptionData = {
    customerId: subscription.customer,
    subscriptionId: subscription.id,
    status: "inactive",
  };

  await prisma.subscription.upsert({
    where: { userId },
    update: {
      ...subscriptionData,
      plan: { connect: { id: existingPlan.id } },
    },
    create: {
      ...subscriptionData,
      user: { connect: { id: userId } },
      plan: { connect: { id: existingPlan.id } },
    },
  });
}

// For any updates in the subscription plans
async function handleSubscriptionUpdated(event) {
  const updatedSubscription = event.data.object;

  const userId = updatedSubscription.metadata?.userId;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!userId || !user) {
    throw Error("No userId passed or user does not exist");
  }

  const userSubscription = await prisma.subscription.findUnique({
    where: {
      userId,
      customerId: updatedSubscription.customer,
    },
    include: { user: true },
  });

  if (!userSubscription) {
    throw Error("No subscription to update");
  }

  const subscriptionItem = updatedSubscription.items.data[0];
  const newPlan = subscriptionItem.plan || null;
  const existingPlan = await prisma.plan.findUnique({
    where: { planId: newPlan?.id },
  });

  // Compare with the plan defined in db
  const validPlan =
    newPlan.id === existingPlan.planId &&
    newPlan.nickname === existingPlan.name;

  if (!newPlan || !validPlan) {
    throw new Error("Plan is invalid");
  }

  // Subscription data to store
  const subscriptionData = {
    subscriptionId: updatedSubscription.id,
    startDate: new Date(subscriptionItem.current_period_start * 1000),
    endDate: new Date(subscriptionItem.current_period_end * 1000),
    status: updatedSubscription.status,
  };

  await prisma.subscription.upsert({
    where: { userId },
    update: {
      ...subscriptionData,
      plan: { connect: { id: existingPlan.id } },
    },
    create: {
      ...subscriptionData,
      user: { connect: { id: userId } },
      plan: { connect: { id: existingPlan.id } },
    },
  });
}

async function handleSubscriptionDeleted(event) {
  const deletedSubscription = event.data.object;

  const userId = deletedSubscription.metadata?.userId;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!userId || !user) {
    throw Error("No userId passed or user does not exist");
  }

  const userSubscription = await prisma.subscription.findUnique({
    where: { userId },
    include: { user: true },
  });

  if (!userSubscription) {
    throw Error("No subscription to delete");
  }

  await prisma.subscription.delete({
    where: { subscriptionId: deletedSubscription.id },
  });
}

async function handleInvoicePaymentSucceded(event) {
  const invoice = event.data.object;

  // Want to update subscription data
  if (invoice.billing_reason.includes("subscription")) {
    const customerId = invoice.customer;
    const subscriptionId = invoice.parent.subscription_details.subscription;

    const userSubscription = await prisma.subscription.findUnique({
      where: { customerId, subscriptionId },
    });

    // Want to handle only recurring payment.succeeded event
    // (ie. Exclude the first time a subscription payment was made)
    if (!userSubscription) {
      throw Error("No matching subscription to update");
    }

    // Verify status is paid
    if (invoice.status !== "paid") {
      throw Error("Payment was succeeded, yet status mismatch");
    }

    const newSubscriptionData =
      await stripe.subscriptions.retrieve(subscriptionId);
    const subscriptionItem = newSubscriptionData.items.data[0];
    const newStartDate = new Date(subscriptionItem.current_period_start * 1000);
    const newEndDate = new Date(subscriptionItem.current_period_end * 1000);

    await prisma.subscription.update({
      where: { customerId, subscriptionId },
      data: {
        startDate: newStartDate,
        endDate: newEndDate,
        status: "active",
      },
    });
  }
}

async function handleInvoicePaymentFailed(event) {
  const invoice = event.data.object;

  // Want to update subscription data
  if (invoice.billing_reason.includes("subscription")) {
    const customerId = invoice.customer;
    const subscriptionId = invoice.parent.subscription_details.subscription;

    const userSubscription = await prisma.subscription.findUnique({
      where: { customerId, subscriptionId },
    });

    if (!userSubscription) {
      throw Error("No matching subscription to update");
    }

    await prisma.subscription.update({
      where: { customerId, subscriptionId },
      data: {
        status: "inactive",
      },
    });
  }
}

async function handleCustomerDeleted(event) {
  const customer = event.data.object;
  const customerId = customer.id;
  if (!customer || !customerId) throw Error("Customer unavailable");

  await prisma.subscription.deleteMany({ where: { customerId } });
}
