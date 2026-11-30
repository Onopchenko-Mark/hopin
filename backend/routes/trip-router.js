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

// { status }: the driver sets any share "confirmed" and back to "unpaid"; the
// rider may mark theirs "marked_paid" for the driver, and back to "unpaid"
// until it is confirmed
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
