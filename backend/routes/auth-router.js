import { Router } from "express";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import {
  googleAuth,
  signup,
  signin,
  getCurrentUser,
  signout,
  validateToken,
  startDemo,
} from "../controllers/auth-controller.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { validateRequestSchema } from "../middleware/validate-request-schema.js";
import {
  emailSchema,
  nameSchema,
  newPasswordSchema,
  text,
} from "../utils/validateInput.js";
import { handleMiddlewareErrors } from "../middleware/error-handler.js";

export const authRouter = Router();

// Failed attempts are limited per email and IP, so a few typos are fine but a
// guessing run is not, and more loosely per IP across all emails, so a shared
// IP (an office or campus network) does not lock its users out. Sign-in allows
// 5 failures per email and IP and 30 per IP in 15 minutes; after that the
// answer is 429 until the 15 minutes since the first failure are over. A
// successful sign-in clears only that email's count. See createRateLimiter.

// Google authentication
authRouter.post(
  "/google",
  createRateLimiter("googleAuthRL", {
    maxAttemptsIP: 10,
    durationIP: 60 * 5,
    maxAttemptsUserIP: 5,
    durationUserIP: 60 * 5,
  }),
  validateRequestSchema({
    body: z.object({ idToken: text().min(1) }),
  }),
  handleMiddlewareErrors,
  googleAuth,
);

// User signup. Every sign-up attempt counts, so an IP can create or probe at
// most 20 accounts per 10 minutes.
authRouter.post(
  "/signup",
  createRateLimiter("signupRL", {
    maxAttemptsIP: 20,
    durationIP: 60 * 10,
    maxAttemptsUserIP: 10,
    durationUserIP: 60 * 10,
    message: "Too many sign-up attempts. Try again later.",
  }),
  validateRequestSchema({
    body: z.object({
      name: nameSchema,
      email: emailSchema,
      password: newPasswordSchema,
    }),
  }),
  handleMiddlewareErrors,
  signup,
);

// User signin
authRouter.post(
  "/signin",
  createRateLimiter("signinRL", {
    maxAttemptsIP: 30,
    durationIP: 60 * 15,
    maxAttemptsUserIP: 5,
    durationUserIP: 60 * 15,
  }),
  validateRequestSchema({
    body: z.object({
      email: emailSchema,
      password: text().min(1, "is required"),
    }),
  }),
  handleMiddlewareErrors,
  signin,
);

// Start a demo: at most 5 per IP an hour
authRouter.post(
  "/demo",
  createRateLimiter("demoRL", {
    maxAttemptsIP: 5,
    durationIP: 60 * 60,
    maxAttemptsUserIP: 5,
    durationUserIP: 60 * 60,
    message: "You have started enough demos for now. Try again in an hour.",
  }),
  handleMiddlewareErrors,
  startDemo,
);

// Get current user info (authenticated)
authRouter.get(
  "/me",
  authenticateToken,
  createRateLimiter("getCurrentUserRL", {
    maxAttemptsIP: 100,
    durationIP: 60 * 10,
    maxAttemptsUserIP: 20,
    durationUserIP: 60,
  }),
  handleMiddlewareErrors,
  getCurrentUser,
);

// User signout
authRouter.post(
  "/signout",
  authenticateToken,
  createRateLimiter("signoutRL", {
    maxAttemptsIP: 100,
    durationIP: 60 * 10,
    maxAttemptsUserIP: 20,
    durationUserIP: 60,
  }),
  handleMiddlewareErrors,
  signout,
);

// Validate token
authRouter.post(
  "/validate-token",
  authenticateToken,
  createRateLimiter("validateTokenRL", {
    maxAttemptsIP: 50,
    durationIP: 60 * 10,
    maxAttemptsUserIP: 5,
    durationUserIP: 60,
  }),
  handleMiddlewareErrors,
  validateToken,
);
