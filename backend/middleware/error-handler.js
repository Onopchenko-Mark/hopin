import { checkRateLimit } from "./rate-limit.js";
import { sendError } from "../utils/httpError.js";

// Placed after a route's rate limiter: a request rejected by the middleware
// before it (bad input, no token, someone else's account) counts as a failure
export async function handleMiddlewareErrors(error, req, res, next) {
  if (
    [400, 401, 403].includes(error.status) &&
    (await checkRateLimit(req, res))
  )
    return;
  next(error);
}

export function notFound(req, res) {
  res.status(404).json({ error: "Not found" });
}

// The last middleware: every error that reaches it is answered in JSON
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  sendError(res, err, `[Express] ${req.method} ${req.originalUrl}`);
}
