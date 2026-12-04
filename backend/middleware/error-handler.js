import { markFailed } from "./rate-limit.js";
import { HttpError } from "../utils/httpError.js";
import { logger } from "../lib/logger.js";

// Placed after a failed-attempt limiter, so a request the middleware between
// them rejects (bad input, no token, someone else's account) counts as a
// failure
export function countRejected(error, req, res, next) {
  if ([400, 401, 403].includes(error.status)) markFailed(req);
  next(error);
}

export function notFound(req, res) {
  res.status(404).json({ error: "Not found" });
}

// The single exit for errors, answering with the API's one shape
// { error: message }. Express 5 forwards rejected async handlers here.
// Only messages written for the client are passed on: an HttpError's, and a
// 4xx from Express middleware such as the body parser (marked expose). A
// unique constraint violation is 409 and a missing record 404. Anything else
// is logged and answered with a generic 500, because its message may leak
// internals.
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err?.code === "P2002") {
    return res.status(409).json({ error: "That conflicts with existing data" });
  }
  if (err?.code === "P2025") {
    return res.status(404).json({ error: "Not found" });
  }
  if (err instanceof HttpError) {
    if (err.headers) res.set(err.headers);
    return res.status(err.status).json({ error: err.message });
  }
  const status = err?.status;
  if (status >= 400 && status < 500 && err.expose === true) {
    return res.status(status).json({ error: err.message });
  }
  logger.error({ err }, `${req.method} ${req.originalUrl} failed`);
  return res.status(500).json({ error: "Internal server error" });
}
