import { HttpError } from "../utils/httpError.js";

export function checkContentType(type = "application/json") {
  return (req, res, next) =>
    next(
      req.is(type) ? undefined : new HttpError(400, "Unexpected content-type"),
    );
}

// Checks req.params, req.query and req.body against the given zod schemas.
// The parsed body (trimmed, lowercased, ... as the schema says) replaces the
// raw one. The first problem found is passed on as a 400.
export function validateRequestSchema(schemas) {
  return (req, res, next) => {
    for (const part of ["params", "query", "body"]) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        const [issue] = result.error.issues;
        const field = issue.path.join(".");
        // Unknown keys are reported in the message itself
        const prefix =
          field && issue.code !== "unrecognized_keys" ? `${field}: ` : "";
        return next(new HttpError(400, prefix + issue.message));
      }
      if (part === "body") req.body = result.data;
    }
    next();
  };
}
