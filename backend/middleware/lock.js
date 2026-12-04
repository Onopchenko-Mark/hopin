import { randomUUID } from "node:crypto";
import redisClient from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { HttpError } from "../utils/httpError.js";

// Deletes the key only while it still holds this request's token, so a
// request whose lock expired cannot delete the lock a later request now holds
const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

export const releaseLock = (key, token) =>
  redisClient.eval(RELEASE, { keys: [key], arguments: [token] });

// Runs handler for one request per user at a time for the given action;
// another one arriving meanwhile gets 409. The lock is released once the
// handler has finished, even if the client disconnected earlier, and expires
// after ttlMs in case the process dies first.
export function withLock(keyPrefix, handler, ttlMs = 10_000) {
  return async function locked(req, res, next) {
    const key = `${keyPrefix}:${req.user.id}`;
    const token = randomUUID();
    let acquired;
    try {
      acquired = await redisClient.set(key, token, { NX: true, PX: ttlMs });
    } catch (error) {
      return next(error);
    }
    if (!acquired) {
      return next(
        new HttpError(
          409,
          "Another request for this action is still in progress",
        ),
      );
    }
    try {
      return await handler(req, res, next);
    } finally {
      releaseLock(key, token).catch((err) =>
        logger.error({ err, key }, "Failed to release lock"),
      );
    }
  };
}
