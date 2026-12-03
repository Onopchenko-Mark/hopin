import { Router } from "express";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import { handleMiddlewareErrors } from "../middleware/error-handler.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import {
  checkContentType,
  validateRequestSchema,
} from "../middleware/validate-request-schema.js";
import {
  DONATION_AMOUNTS,
  createDonationCheckout,
  getDonationOptions,
} from "../controllers/donation-controller.js";

export const donationRouter = Router();

// Where Stripe sends the donor back: the page they donated from. Only the
// pages the account modal opens on, so it can never point off the site or
// anywhere else on it. Group ids are letters, digits and dashes: UUIDs, or
// for older groups their first join code (lowercase ones like "k3x-042"
// before newGroupCode()).
const RETURN_PATH = /^\/(home|group\/[A-Za-z0-9-]{1,36})$/;

// The preset amounts, and whether Stripe runs in test mode
donationRouter.get("/options", getDonationOptions);

donationRouter.post(
  "/checkout",
  authenticateToken,
  // Every checkout counts, not only failures (see createDonationCheckout)
  createRateLimiter("donationCheckoutRL", {
    maxAttemptsIP: 10,
    durationIP: 60 * 10,
    maxAttemptsUserIP: 3,
    durationUserIP: 60 * 15,
    message:
      "You have opened enough checkouts for now. Try again in a few minutes.",
  }),
  checkContentType("application/json"),
  validateRequestSchema({
    body: z.strictObject({
      amount: z.literal(DONATION_AMOUNTS, {
        error: `must be one of ${DONATION_AMOUNTS.join(", ")} (cents)`,
      }),
      returnTo: z
        .string()
        .regex(RETURN_PATH, { error: "must be /home or /group/<id>" })
        .default("/home"),
    }),
  }),
  handleMiddlewareErrors,
  createDonationCheckout,
);
