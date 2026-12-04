import { InvalidTokenError, verifyJWT } from "../utils/jwt.js";
import { HttpError } from "../utils/httpError.js";

// The token of an "Authorization: Bearer <token>" header, or null for a
// missing header or another scheme
export const parseBearer = (header) =>
  /^Bearer +(\S+)$/i.exec(header ?? "")?.[1] ?? null;

// Signs the request in as the token's user (req.user), or answers 401
export async function authenticateToken(req, res, next) {
  const token = parseBearer(req.headers.authorization);
  if (!token) return next(new HttpError(401, "Authentication required"));
  try {
    req.user = await verifyJWT(token, false);
    next();
  } catch (err) {
    // 401, not 403: the client signs out on it, while a 403 is about what
    // a valid user may not do. An outage says nothing about the token.
    if (!(err instanceof InvalidTokenError)) return next(err);
    return next(new HttpError(401, "Invalid or expired token"));
  }
}

// For routes about one account (/users/:id/...): only its owner may use them
export function requireSelf(req, res, next) {
  next(
    req.params.id === req.user.id
      ? undefined
      : new HttpError(403, "You can only access your own account"),
  );
}
