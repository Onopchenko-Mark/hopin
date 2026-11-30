import { logger } from "../lib/logger.js";

// An error that carries the HTTP status to answer with. Throwing one inside a
// transaction rolls it back.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Answers with the API's one error shape, { error: message }. Only messages
// written for the client are passed on: an HttpError's, and those of the
// errors Express middleware such as the body parser raises for a bad request
// (marked expose). A unique constraint violation is 409 and a missing record
// 404. Anything else, such as a library error that happens to carry a 4xx
// status, is logged and answered with a generic 500.
export function sendError(res, err, context) {
  if (err?.code === "P2002") {
    return res.status(409).json({ error: "That conflicts with existing data" });
  }
  if (err?.code === "P2025") {
    return res.status(404).json({ error: "Not found" });
  }
  const status = err?.status;
  if (
    status >= 400 &&
    status < 500 &&
    (err instanceof HttpError || err.expose === true)
  ) {
    return res.status(status).json({ error: err.message });
  }
  logger.error({ err }, context);
  return res.status(500).json({ error: "Internal server error" });
}
