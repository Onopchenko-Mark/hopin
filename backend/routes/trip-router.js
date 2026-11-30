import { Router } from "express";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import {
  checkContentType,
  validateRequestSchema,
} from "../middleware/validate-request-schema.js";
import {
  getTrip,
  getTripDefaults,
  listTrips,
  updateShare,
} from "../controllers/trip-controller.js";

// Trips are started and finished through their group (/api/groups/:id/trip).
// These routes outlive the group.
export const tripRouter = Router();

tripRouter.get(
  "/",
  authenticateToken,
  validateRequestSchema({
    query: z.strictObject({ cursor: z.string().max(100).optional() }),
  }),
  listTrips,
);

tripRouter.get("/defaults", authenticateToken, getTripDefaults);
tripRouter.get("/:id", authenticateToken, getTrip);

// { status }: the rider marks their share "marked_paid" or back "unpaid"; the
// driver "confirmed" it or declines it back to "unpaid"
tripRouter.patch(
  "/:id/shares/:participantId",
  authenticateToken,
  checkContentType(),
  validateRequestSchema({
    body: z.strictObject({
      status: z.enum(["unpaid", "marked_paid", "confirmed"]),
    }),
  }),
  updateShare,
);
