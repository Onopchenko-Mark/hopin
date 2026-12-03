import { createHash } from "node:crypto";
import redisClient from "../lib/redis.js";
import { clientKey } from "../lib/client-key.js";
import { RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";
import { logger } from "../lib/logger.js";

// The account a request is about: the signed-in user, or a short hash of the
// email it signs in or up with (normalized like the account's email, so case
// does not matter). The limiter runs before validation, so an email longer
// than any valid one gives "anon": a client cannot make the Redis key large,
// and no email is stored in a key name.
const accountOf = (req) => {
  if (req.user?.id) return req.user.id;
  const email = req.body?.email;
  if (typeof email !== "string") return "anon";
  const normalized = email.trim().toLowerCase();
  if (normalized.length > 254) return "anon";
  return (
    "e:" + createHash("sha256").update(normalized).digest("hex").slice(0, 32)
  );
};

// rate-limiter-flexible recognizes node-redis by a class name that node-redis
// 5 and later no longer use, so the client type is given explicitly
const redisLimiter = (options) =>
  new RateLimiterRedis({
    storeClient: redisClient,
    useRedisPackage: true,
    ...options,
  });

// Limits failed requests (a wrong password, an unknown group code, ...) in two
// fixed windows: per client IP (see clientKey) across all accounts
// (maxAttemptsIP failures per durationIP seconds) and per account from that
// IP (maxAttemptsUserIP per durationUserIP seconds). The failure that reaches
// a limit is still answered normally; requests after it get 429 with
// Retry-After until the window that counted them ends. Every request reserves a point in both windows before it
// runs, so parallel requests cannot race past the limit, and the point is
// given back unless the controller records a failure with checkRateLimit or
// consumeFailedAttempts. On success resetFailAttempts also clears the
// per-account window, but not the IP's: signing in to one account must not
// wipe the failures an IP has piled up against others. Any other outcome is
// refunded once the response is sent. Routes where every request is costly
// (demo, sign-up, checkout) record each one as a failure. message is what a
// 429 says.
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
  const byIP = redisLimiter({
    keyPrefix: `${actionKeyPrefix}-ip`,
    points: maxAttemptsIP,
    duration: durationIP,
  });
  const byUserIP = redisLimiter({
    keyPrefix: `${actionKeyPrefix}-user-ip`,
    points: maxAttemptsUserIP,
    duration: durationUserIP,
  });

  return async (req, res, next) => {
    const ipKey = clientKey(req.ip);
    const userIPKey = `${accountOf(req)}_${ipKey}`;
    const windows = [
      [byIP, ipKey],
      [byUserIP, userIPKey],
    ];
    const results = await Promise.allSettled(
      windows.map(([limiter, key]) => limiter.consume(key)),
    );
    const errors = results.flatMap((r) =>
      r.status === "rejected" ? [r.reason] : [],
    );
    if (errors.length === 0) {
      const rl = { byIP, byUserIP, ipKey, userIPKey, message, settled: false };
      req.rateLimit = rl;
      // After the controller has answered; a client that hangs up before
      // then keeps its point
      res.once("finish", () =>
        refund(rl).catch((err) =>
          logger.error({ err }, "Could not refund a rate limit point"),
        ),
      );
      return next();
    }

    // A request turned away counts nothing: give back what its consume added
    try {
      await Promise.all(
        windows
          .filter(
            (_, i) =>
              results[i].status === "fulfilled" ||
              results[i].reason instanceof RateLimiterRes,
          )
          .map(([limiter, key]) => limiter.reward(key)),
      );
    } catch (error) {
      return next(error);
    }
    const failure = errors.find((e) => !(e instanceof RateLimiterRes));
    if (failure) return next(failure);
    tooManyRequests(
      res,
      Math.max(...errors.map((e) => e.msBeforeNext)),
      message,
    );
  };
}

async function refund(rl) {
  if (rl.settled) return;
  rl.settled = true;
  await Promise.all([
    rl.byIP.reward(rl.ipKey),
    rl.byUserIP.reward(rl.userIPKey),
  ]);
}

// Limits every request, not only failures: at most perUser per signed-in
// user and, if given, perIP per client IP, in fixed windows of duration
// seconds. Use after authenticateToken. A request over a limit gets 429.
// The user's limit is checked first, so one user's retries past it do not
// use up the IP's, which other accounts behind that address share.
export function createRequestLimiter(
  keyPrefix,
  {
    perUser,
    perIP,
    duration,
    message = "Too many updates. Try again shortly.",
  },
) {
  const limits = [
    [perUser, "user", (req) => req.user.id],
    [perIP, "ip", (req) => clientKey(req.ip)],
  ]
    .filter(([points]) => points)
    .map(([points, scope, keyOf]) => [
      redisLimiter({
        keyPrefix: `${keyPrefix}-${scope}`,
        points,
        duration,
      }),
      keyOf,
    ]);
  return async (req, res, next) => {
    try {
      for (const [limiter, keyOf] of limits) await limiter.consume(keyOf(req));
    } catch (error) {
      if (!(error instanceof RateLimiterRes)) return next(error);
      return tooManyRequests(res, error.msBeforeNext, message);
    }
    next();
  };
}

export function tooManyRequests(res, msBeforeNext, error) {
  res.set("Retry-After", String(Math.max(1, Math.ceil(msBeforeNext / 1000))));
  res.status(429).json({ error });
}

// Records a failure: the point this request reserved is kept
export async function consumeFailedAttempts(req) {
  if (req.rateLimit) req.rateLimit.settled = true;
}

// Records a failure. Returns whether it answered 429, which no longer
// happens: the reservation already kept this request within the limit.
export async function checkRateLimit(req) {
  await consumeFailedAttempts(req);
  return false;
}

// Records a success: gives back the IP point (unless the request was already
// counted) and clears the account's failures from this IP
export async function resetFailAttempts(req) {
  const rl = req.rateLimit;
  if (!rl) return;
  const counted = rl.settled;
  rl.settled = true;
  await Promise.all([
    rl.byUserIP.delete(rl.userIPKey),
    counted || rl.byIP.reward(rl.ipKey),
  ]);
}
