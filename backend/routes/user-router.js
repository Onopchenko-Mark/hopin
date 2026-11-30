import { Router } from "express";
import { authenticateToken } from "../middleware/auth.js";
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
        res.status(status).json({ error: error.message });
    });
}

// Refuses another user's profile before the request body is read
function requireSelf(req, res, next) {
    if (req.params.id !== req.user.id) {
        return res
            .status(403)
            .json({ error: "You can only update your own profile" });
    }
    next();
}

// Update the user's name and avatar. The lock is taken last, so a request
// rejected before the controller runs does not hold it.
userRouter.patch(
    "/:id",
    authenticateToken,
    requireSelf,
    checkContentType("multipart/form-data"),
    parseUpload,
    validateRequestSchema({
        bodySchema: {
            name: { required: false, type: "string" },
            avatar: { required: false, type: "string" },
        },
        paramsSchema: { id: { required: true, type: "string" } },
    }),
    createLock("updateProfileLock"),
    handleMiddlewareErrors,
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
    validateRequestSchema({
        paramsSchema: { id: { required: true, type: "string" } },
    }),
    handleMiddlewareErrors,
    getSubscriptionstatus,
);

userRouter.patch(
    "/:id/position",
    authenticateToken,
    requireSubscription,
    createLock("updatePositionLock"),
    checkContentType("application/json"),
    validateRequestSchema({
        bodySchema: {
            longitude: { required: true, type: "number", coerce: true },
            latitude: { required: true, type: "number", coerce: true },
        },
        querySchema: { field: { required: true, type: "string" } },
        paramsSchema: { id: { required: true, type: "string" } },
    }),
    handleMiddlewareErrors,
    updatePostion,
);

// The content type is checked before the lock is taken, so a rejected request
// does not hold the lock
userRouter.patch(
    "/:id/destination",
    authenticateToken,
    checkContentType("application/json"),
    createLock("updateDestinationLock"),
    handleMiddlewareErrors,
    updateDestination,
);

userRouter.delete(
    "/:id/destination",
    authenticateToken,
    createLock("updateDestinationLock"),
    handleMiddlewareErrors,
    updateDestination,
);

userRouter.delete(
    "/:id",
    authenticateToken,
    createRateLimiter("deleteUserRL"),
    createLock("deleteUserLock"),
    validateRequestSchema({
        paramsSchema: { id: { required: true, type: "string" } },
    }),
    handleMiddlewareErrors,
    deleteUser,
);

userRouter.get(
    "/me/group",
    authenticateToken,
    createRateLimiter("getSubscriptionStatusRL", {
        maxAttemptsIP: 100,
        durationIP: 60,
        maxAttemptsUserIP: 50,
    }),
    getUserGroup,
);