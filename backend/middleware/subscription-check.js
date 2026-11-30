import {
  checkRateLimit,
  consumeFailedAttempts,
  resetFailAttempts,
} from "./rate-limit.js";
import { prisma } from "../lib/prisma.js";
import { STRIPE_ENABLED } from "../lib/stripe.js";
import { HttpError } from "../utils/httpError.js";
import { logger } from "../lib/logger.js";

export async function requireSubscription(req, res, next) {
  if (!STRIPE_ENABLED) return next();

  try {
    const userId = req.user?.id;
    if (!userId) {
      return next(new HttpError(401, "Authentication required"));
    }

    // get user subscription status
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        subscription: true,
      },
    });

    if (!user) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }

    const subscription = user.subscription;
    const subscriptionStatus = subscription?.status || "inactive";

    if (subscriptionStatus !== "active") {
      await consumeFailedAttempts(req);
      return res.status(402).json({
        error: "Active subscription required",
        subscriptionStatus,
        redirectUrl: "/account/subscribe",
      });
    }

    await resetFailAttempts(req);
    req.subscription = subscription;
    next();
  } catch (error) {
    logger.error({ err: error }, "Subscription middleware error");
    await consumeFailedAttempts(req);
    const err = new Error("Failed to verify subscription status");
    err.status = 500;
    return next(err);
  }
}
