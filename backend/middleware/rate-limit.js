import redisClient from "../lib/redis.js";
import { RateLimiterRedis } from "rate-limiter-flexible";

// The account a request is about: the signed-in user, or the email it signs in
// or up with (normalized like the account's email, so case does not matter)
const accountOf = (req) =>
  req.user?.id ??
  (typeof req.body?.email === "string"
    ? req.body.email.trim().toLowerCase()
    : "anon");

// Limits failed requests (a wrong password, an unknown group code, ...) in two
// fixed windows: per client IP across all accounts (maxAttemptsIP failures per
// durationIP seconds) and per account from that IP (maxAttemptsUserIP per
// durationUserIP seconds). The failure that reaches a limit is still answered
// normally; requests after it get 429 with Retry-After until the window that
// counted them ends. Controllers record failures with checkRateLimit or
// consumeFailedAttempts and call resetFailAttempts on success, which clears
// only the per-account window: signing in to one account must not wipe the
// failures an IP has piled up against others. message is what a 429 says.
export function createRateLimiter(
  actionKeyPrefix,
  {
    maxAttemptsIP = 20,
    durationIP = 60,
    maxAttemptsUserIP = 5,
    durationUserIP = 5 * 60,
    message = "Too many failed attempts. Try again later.",
  } = {},
) {
  const byIP = new RateLimiterRedis({
    storeClient: redisClient,
    keyPrefix: `${actionKeyPrefix}-ip`,
    points: maxAttemptsIP,
    duration: durationIP,
  });
  const byUserIP = new RateLimiterRedis({
    storeClient: redisClient,
    keyPrefix: `${actionKeyPrefix}-user-ip`,
    points: maxAttemptsUserIP,
    duration: durationUserIP,
  });

  return async (req, res, next) => {
    try {
      const ipKey = req.ip;
      const userIPKey = `${accountOf(req)}_${ipKey}`;
      const [resIP, resUserIP] = await Promise.all([
        byIP.get(ipKey),
        byUserIP.get(userIPKey),
      ]);
      const waits = [
        [resIP, maxAttemptsIP],
        [resUserIP, maxAttemptsUserIP],
      ]
        .filter(([state, max]) => state && state.consumedPoints >= max)
        .map(([state]) => state.msBeforeNext);
      if (waits.length > 0) {
        return tooManyRequests(res, Math.max(...waits), message);
      }

      req.rateLimit = { byIP, byUserIP, ipKey, userIPKey, message };
      next();
    } catch (error) {
      next(error);
    }
  };
}

function tooManyRequests(res, msBeforeNext, error) {
  res.set("Retry-After", String(Math.max(1, Math.ceil(msBeforeNext / 1000))));
  res.status(429).json({ error });
}

// Records a failure. Resolves to the milliseconds to wait if this failure
// went over a limit (only possible when requests race past the check above).
export async function consumeFailedAttempts(req) {
  const rl = req.rateLimit;
  if (!rl) return 0;
  try {
    await Promise.all([
      rl.byIP.consume(rl.ipKey),
      rl.byUserIP.consume(rl.userIPKey),
    ]);
    return 0;
  } catch (error) {
    if (error?.msBeforeNext !== undefined) return error.msBeforeNext;
    throw error;
  }
}

// Records a failure and, if it went over a limit, answers 429 and returns true
export async function checkRateLimit(req, res) {
  const msBeforeNext = await consumeFailedAttempts(req);
  if (msBeforeNext > 0) {
    tooManyRequests(res, msBeforeNext, req.rateLimit.message);
    return true;
  }
  return false;
}

export async function resetFailAttempts(req) {
  const rl = req.rateLimit;
  if (rl) await rl.byUserIP.delete(rl.userIPKey);
}
