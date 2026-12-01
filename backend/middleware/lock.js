import { randomUUID } from "node:crypto";
import redisClient from "../lib/redis.js";
import { logger } from "../lib/logger.js";

// Deletes the key only while it still holds this request's token, so a
// request whose lock expired cannot delete the lock a later request now holds
const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

export const releaseLock = (key, token) =>
  redisClient.eval(RELEASE, { keys: [key], arguments: [token] });

// Lets one request per user through at a time for the given action; another
// one arriving meanwhile gets 409. The lock is released when the response has
// been sent (or the connection closed), however the request ended, and
// expires after ttlMs in case the process dies first.
export function createLock(keyPrefix, ttlMs = 10_000) {
  return async function lock(req, res, next) {
    const key = `${keyPrefix}:${req.user.id}`;
    const token = randomUUID();
    try {
      const acquired = await redisClient.set(key, token, {
        NX: true,
        PX: ttlMs,
      });
      if (!acquired) {
        return res.status(409).json({
          error: "Another request for this action is still in progress",
        });
      }
    } catch (error) {
      return next(error);
    }

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      releaseLock(key, token).catch((err) =>
        logger.error({ err, key }, "Failed to release lock"),
      );
    };
    res.once("finish", release);
    res.once("close", release);
    next();
  };
}
