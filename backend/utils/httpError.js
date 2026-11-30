// An error that carries the HTTP status to answer with. Throwing one inside a
// transaction rolls it back.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Answers with err's status, mapping a unique constraint violation to 409 and
// a missing record to 404. Anything else is logged and answered with 500.
export function sendError(res, err, context) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err?.code === "P2002") {
    return res.status(409).json({ error: "That conflicts with existing data" });
  }
  if (err?.code === "P2025") {
    return res.status(404).json({ error: "Not found" });
  }
  console.error(`${context}:`, err);
  return res.status(500).json({ error: "Internal server error" });
}
