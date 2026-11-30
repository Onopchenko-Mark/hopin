import { Router } from "express";
import { authenticateToken } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { handleMiddlewareErrors } from "../middleware/error-handler.js";
import {
  createGroup,
  joinGroup,
  leaveGroup,
  getGroup,
  becomeDriver,
  unbecomeDriver,
  updateGroupRoute,
} from "../controllers/group-controller.js";

const groupRouter = Router();

// Only failed joins (unknown codes) use up attempts
groupRouter.post(
  "/:id/join",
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

groupRouter.post("/:id/leave", authenticateToken, leaveGroup);

groupRouter.post("/:id/become-driver", authenticateToken, becomeDriver);
groupRouter.post("/:id/unbecome-driver", authenticateToken, unbecomeDriver);

groupRouter.post("/", authenticateToken, createGroup);
groupRouter.get("/:id", authenticateToken, getGroup);

groupRouter.put("/:id/route", authenticateToken, updateGroupRoute);

export default groupRouter;
