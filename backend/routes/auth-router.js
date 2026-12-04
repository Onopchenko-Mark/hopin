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
import { countRejected } from "../middleware/error-handler.js";

export const authRouter = Router();

// The credential endpoints limit failed attempts per email and IP, so a few
// typos are fine but a guessing run is not, and more loosely per IP, so users
// behind one shared IP do not lock each other out. See createRateLimiter.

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
  countRejected,
  googleAuth,
);

// Every sign-up attempt counts, so an IP can create or probe at most 20
// accounts per 10 minutes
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
  countRejected,
  signup,
);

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
  countRejected,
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
  startDemo,
);

// A failure here is no guess at a credential, so these have no
// failed-attempt limiter
authRouter.get("/me", authenticateToken, getCurrentUser);
authRouter.post("/signout", authenticateToken, signout);
authRouter.post("/validate-token", authenticateToken, validateToken);
