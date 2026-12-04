import { Router } from "express";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import {
  createRateLimiter,
  createRequestLimiter,
} from "../middleware/rate-limit.js";
import { countRejected } from "../middleware/error-handler.js";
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
import { MAX_GROUP_SIZE, MAX_ROUTE_COORDINATES } from "../lib/groups.js";
import {
  isRouteGeometry,
  locationSchema,
  text,
} from "../utils/validateInput.js";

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
  countRejected,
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

// Far more than any real route has: 10,000 points take about 45 KB
const MAX_ROUTE_POINTS = 100_000;
// No road leg is longer than half the earth's circumference. The cap keeps a
// trip's meters and fuel cost in cents within the database's 32-bit integers.
const MAX_LEG_METERS = 20_000_000;
const length = z.number().min(0);
const leg = length.max(MAX_LEG_METERS);

// The route the driver planned with the Mapbox Directions API: geometry is
// its polyline6 and legs the meters of each leg. Only what clients read is
// kept. The first route coordinate is the start, so checkpoints has one
// fewer. A stop's name is only a label, so a blank one is kept.
const routeSchema = z
  .object({
    geometry: z
      .string()
      .refine(
        (g) => isRouteGeometry(g, MAX_ROUTE_POINTS),
        `must be an encoded polyline of at most ${MAX_ROUTE_POINTS} points, with latitudes within 90 degrees and longitudes within 180`,
      ),
    distance: length,
    duration: length,
    checkpoints: z
      .array(
        z.object({
          // "<userId>:pickup" or a place id
          id: z.string().min(1).max(256),
          name: z.string().max(500).trim(),
          // hex or hsl()
          color: z.string().min(1).max(64),
          location: locationSchema,
        }),
      )
      .max(MAX_ROUTE_COORDINATES - 1),
    legs: z.array(leg),
    // During a trip: meters driven since the last stop done
    drivenMeters: leg.optional(),
  })
  // Leg i ends at checkpoint i and the first starts at the driver; a driver
  // without a location starts at the first checkpoint, one leg fewer
  .refine(
    ({ legs, checkpoints }) =>
      legs.length === checkpoints.length ||
      legs.length === checkpoints.length - 1,
    {
      path: ["legs"],
      message:
        "must be one per checkpoint, or one fewer when the route starts at the first checkpoint",
    },
  );

// An empty body clears the route
groupRouter.put(
  "/:id/route",
  authenticateToken,
  createRequestLimiter("routeRL", ROUTE_LIMIT),
  validateRequestSchema({
    body: z.preprocess(
      (body) => (Object.keys(body).length === 0 ? null : body),
      routeSchema.nullable(),
    ),
  }),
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
