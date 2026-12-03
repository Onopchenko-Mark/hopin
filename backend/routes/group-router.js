import { Router } from "express";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import {
  createRateLimiter,
  createRequestLimiter,
} from "../middleware/rate-limit.js";
import { handleMiddlewareErrors } from "../middleware/error-handler.js";
import {
  createGroup,
  joinGroup,
  leaveGroup,
  getGroup,
  newJoinCode,
  removeGroupMember,
  becomeDriver,
  unbecomeDriver,
  updateGroupRoute,
} from "../controllers/group-controller.js";
import {
  cancelTrip,
  finishTrip,
  previewTrip,
  startTrip,
  updateTripProgress,
} from "../controllers/trip-controller.js";
import {
  checkContentType,
  validateRequestSchema,
} from "../middleware/validate-request-schema.js";
import { MAX_GROUP_SIZE } from "../lib/groups.js";
import { text } from "../utils/validateInput.js";

const groupRouter = Router();

// Only failed joins (unknown codes) use up attempts
groupRouter.post(
  "/:code/join",
  authenticateToken,
  createRateLimiter("joinGroupRL", {
    maxAttemptsIP: 30,
    durationIP: 60,
    maxAttemptsUserIP: 10,
    durationUserIP: 10 * 60,
  }),
  handleMiddlewareErrors,
  joinGroup,
);

// Each locks the group and is sent to all of it; one budget for them all
export const MEMBERSHIP_LIMIT = { perUser: 30, duration: 60 };
const membershipLimit = createRequestLimiter("membershipRL", MEMBERSHIP_LIMIT);

groupRouter.post("/", authenticateToken, membershipLimit, createGroup);
groupRouter.post("/:id/leave", authenticateToken, membershipLimit, leaveGroup);
groupRouter.post(
  "/:id/become-driver",
  authenticateToken,
  membershipLimit,
  becomeDriver,
);
groupRouter.post(
  "/:id/unbecome-driver",
  authenticateToken,
  membershipLimit,
  unbecomeDriver,
);
// Owner only
groupRouter.delete(
  "/:id/members/:userId",
  authenticateToken,
  membershipLimit,
  removeGroupMember,
);
groupRouter.post(
  "/:id/join-code",
  authenticateToken,
  membershipLimit,
  newJoinCode,
);

groupRouter.get("/:id", authenticateToken, getGroup);

// Route changes and trip progress lock the group and are sent to all of it,
// so each is limited per driver; reordering stops or checking them off is
// far slower than this (duration in seconds)
export const ROUTE_LIMIT = { perUser: 30, duration: 60 };
export const TRIP_PROGRESS_LIMIT = { perUser: 30, duration: 60 };

groupRouter.put(
  "/:id/route",
  authenticateToken,
  createRequestLimiter("routeRL", ROUTE_LIMIT),
  updateGroupRoute,
);

// The driver starts a trip from the stored route, and cancels or finishes it
groupRouter.post("/:id/trip", authenticateToken, startTrip);
groupRouter.delete("/:id/trip", authenticateToken, cancelTrip);
groupRouter.put(
  "/:id/trip/progress",
  authenticateToken,
  createRequestLimiter("tripProgressRL", TRIP_PROGRESS_LIMIT),
  checkContentType(),
  validateRequestSchema({
    body: z
      .strictObject({
        from: z.int().min(0),
        doneStops: z.int().min(0),
        stopId: z.string().min(1).nullable(),
      })
      .refine(
        (b) => Math.abs(b.doneStops - b.from) === 1,
        "doneStops must be one more or one fewer than from",
      ),
  }),
  updateTripProgress,
);

// At most the given number of decimals, as the database stores them
const decimals = (places) => (value) =>
  Math.abs(value * 10 ** places - Math.round(value * 10 ** places)) < 1e-6;
const finishBody = validateRequestSchema({
  body: z.strictObject({
    // CAD per litre
    gasPrice: z
      .number()
      .min(0)
      .max(10)
      .refine(decimals(3), "must have at most 3 decimals"),
    // L/100km
    fuelEfficiency: z
      .number()
      .min(0)
      .max(100)
      .refine(decimals(2), "must have at most 2 decimals"),
    // Tolls, parking, ...
    extras: z
      .array(
        z.strictObject({
          label: text().trim().min(1, "is required").max(60),
          amountCents: z.int().min(1).max(100_000),
        }),
      )
      .max(10)
      .default([]),
    // Riders who did not come
    removeParticipantIds: z.array(z.string()).max(MAX_GROUP_SIZE).default([]),
    overrideTotalCents: z.int().min(0).max(1_000_000).nullish(),
  }),
});
groupRouter.post(
  "/:id/trip/preview",
  authenticateToken,
  checkContentType(),
  finishBody,
  previewTrip,
);
groupRouter.post(
  "/:id/trip/finish",
  authenticateToken,
  checkContentType(),
  finishBody,
  finishTrip,
);

export default groupRouter;
