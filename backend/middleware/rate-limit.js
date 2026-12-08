import { createHash } from "node:crypto";
import redisClient from "../lib/redis.js";
import { clientKey } from "../lib/client-key.js";
import { RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";
import { MemoryStore } from "express-rate-limit";
import { logger } from "../lib/logger.js";
import { HttpError } from "../utils/httpError.js";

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

// Limits failed attempts (a wrong password, an unknown join code, ...) per
// client IP across accounts and per account from that IP, in fixed windows.
// Lifecycle: every request reserves a point in both windows before it runs,
// so parallel requests cannot race past the limit. The controller then calls
// markFailed to keep the point, or resetFailAttempts on success to clear the
// account's window (not the IP's: one good sign-in must not wipe an IP's
// failures against other accounts). A point nobody settled is refunded once
// the response is sent. Routes where every request is costly (sign-up, demo,
// checkout) call markFailed up front. Once a window is full, requests get 429
// (saying message) with Retry-After until it ends.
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
      // A client that hangs up before the answer keeps its point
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
    next(
      tooManyRequests(Math.max(...errors.map((e) => e.msBeforeNext)), message),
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
      return next(tooManyRequests(error.msBeforeNext, message));
    }
    next();
  };
}

// A 429 saying message, with Retry-After in whole seconds
export const tooManyRequests = (msBeforeNext, message) =>
  new HttpError(429, message, {
    "Retry-After": String(Math.max(1, Math.ceil(msBeforeNext / 1000))),
  });

// Records a failure: the point this request reserved is kept
export function markFailed(req) {
  if (req.rateLimit) req.rateLimit.settled = true;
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

// A store for the API request limit in app.js. resetApiLimits clears every
// one; the tests call it before each test.
const apiLimitStores = new Set();
export function apiLimitStore() {
  const store = new MemoryStore();
  apiLimitStores.add(store);
  return store;
}
export const resetApiLimits = () =>
  apiLimitStores.forEach((store) => store.resetAll());
