import { Router } from "express";
import { z } from "zod";
import { authenticateToken, requireSelf } from "../middleware/auth.js";
import { requireSubscription } from "../middleware/subscription-check.js";
import multer from "multer";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { createLock } from "../middleware/lock.js";
import {
  checkContentType,
  validateRequestSchema,
} from "../middleware/validate-request-schema.js";
import { handleMiddlewareErrors } from "../middleware/error-handler.js";
import {
  deleteUser,
  getSubscriptionstatus,
  updatePostion,
  updateProfile,
  updateDestination,
  getUserGroup,
} from "../controllers/user-controller.js";
import { MAX_AVATAR_BYTES } from "../lib/avatars.js";
import { nameSchema } from "../utils/validateInput.js";
import { HttpError } from "../utils/httpError.js";

export const userRouter = Router();

// The avatar is kept in memory: updateProfile checks it and writes the file.
// The only text fields are name and the current avatar path, so text is
// capped too, or many large fields could fill memory.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_AVATAR_BYTES,
    files: 1,
    fields: 2,
    fieldSize: 1024,
  },
}).single("avatar");

function parseUpload(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    next(new HttpError(status, error.message));
  });
}

// Every /:id route is only for the signed-in user's own account, and checks
// that before reading the body. Failures still count toward the rate limit of
// the routes that have one, which is why the limiter comes first there.

const coordinate = (limit) => z.number().min(-limit).max(limit);

// Update the user's name and avatar. Invalid names and files count as
// failures. The lock is taken last, so a request rejected before the
// controller runs does not wait on it. Two uploads at once would otherwise
// each delete only the avatar they replaced and leave one file behind.
userRouter.patch(
  "/:id",
  authenticateToken,
  createRateLimiter("updateProfileRL", {
    maxAttemptsIP: 50,
    durationIP: 60 * 10,
    maxAttemptsUserIP: 10,
    durationUserIP: 60 * 10,
  }),
  requireSelf,
  checkContentType("multipart/form-data"),
  parseUpload,
  validateRequestSchema({
    body: z.strictObject({
      name: nameSchema.optional(),
      avatar: z.string().optional(),
    }),
  }),
  handleMiddlewareErrors,
  createLock("updateProfileLock"),
  updateProfile,
);

userRouter.get(
  "/:id/subscription-status",
  authenticateToken,
  createRateLimiter("getSubscriptionStatusRL", {
    maxAttemptsIP: 100,
    durationIP: 60,
    maxAttemptsUserIP: 50,
  }),
  requireSelf,
  handleMiddlewareErrors,
  getSubscriptionstatus,
);

// A single UPDATE, so concurrent calls need no lock: the last one wins
userRouter.patch(
  "/:id/position",
  authenticateToken,
  requireSelf,
  requireSubscription,
  checkContentType("application/json"),
  validateRequestSchema({
    query: z.object({ field: z.literal("location") }),
    body: z.object({
      latitude: coordinate(90),
      longitude: coordinate(180),
    }),
  }),
  updatePostion,
);

// updateDestination locks the user's row, so concurrent calls run one after
// another without a Redis lock
userRouter.patch(
  "/:id/destination",
  authenticateToken,
  requireSelf,
  checkContentType("application/json"),
  updateDestination,
);

userRouter.delete(
  "/:id/destination",
  authenticateToken,
  requireSelf,
  updateDestination,
);

userRouter.delete(
  "/:id",
  authenticateToken,
  createRateLimiter("deleteUserRL"),
  requireSelf,
  handleMiddlewareErrors,
  createLock("deleteUserLock"),
  deleteUser,
);

userRouter.get("/me/group", authenticateToken, getUserGroup);
