import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import redisClient from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";

// No token outlives this, in seconds
const MAX_TOKEN_LIFETIME = 7 * 24 * 60 * 60;

// An access token lasts an hour and a refresh token 7 days. A demo visitor
// has no password to sign in again with, so their access token lasts until
// the demo ends (demoExpiresAt) and is marked as a demo's.
const signJWT = async (
  userId,
  email,
  { refresh = false, demoExpiresAt } = {},
) => {
  const jti = randomUUID();
  const expireAfter = demoExpiresAt
    ? Math.ceil((demoExpiresAt.getTime() - Date.now()) / 1000)
    : refresh
      ? MAX_TOKEN_LIFETIME
      : 60 * 60;

  const payload = {
    id: userId,
    email,
    type: refresh ? "refresh" : "access",
    jti,
    ...(demoExpiresAt && { demo: true }),
  };

  const token = jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: expireAfter,
  });

  // The jti records its owner. It is also listed under the user, scored by
  // when it expires, so revokeUserTokens can end every session of the
  // account. Expired entries are dropped here, so the list stays short.
  const now = Math.floor(Date.now() / 1000);
  await redisClient
    .multi()
    .set(`jti:${jti}`, String(userId), { EX: expireAfter })
    .zRemRangeByScore(userTokensKey(userId), "-inf", now)
    .zAdd(userTokensKey(userId), { score: now + expireAfter, value: jti })
    .expire(userTokensKey(userId), 7 * 24 * 60 * 60)
    .exec();

  return token;
};

const userTokensKey = (userId) => `user-tokens:${userId}`;

// Invalidates every token issued to the user, on every device. A token
// issued while this runs is refused by verifyJWT once the account is gone.
const revokeUserTokens = async (userId) => {
  const jtis = await redisClient.zRange(userTokensKey(userId), 0, -1);
  await redisClient.del([
    ...jtis.map((jti) => `jti:${jti}`),
    userTokensKey(userId),
  ]);
};

// Thrown only when the token itself is bad. A failed Redis or database
// lookup is thrown as is, so it becomes a 500 instead of signing the user out.
class InvalidTokenError extends Error {}

const verifyJWT = async (token, isRefresh = false) => {
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    throw new InvalidTokenError("Invalid or expired token");
  }

  if (decoded.type !== (isRefresh ? "refresh" : "access")) {
    throw new InvalidTokenError("Invalid token type");
  }

  // The jti must have been issued to the account the token names
  if ((await redisClient.get(`jti:${decoded.jti}`)) !== decoded.id) {
    throw new InvalidTokenError("Invalid or revoked token");
  }

  // The account must still exist: a sign-in racing its deletion can issue a
  // token revokeUserTokens never saw. A demo also ends when its time is up,
  // even before the sweep deletes it.
  const live = await prisma.user.count({
    where: {
      id: decoded.id,
      ...(decoded.demo && { demoExpiresAt: { gt: new Date() } }),
    },
  });
  if (!live) {
    throw new InvalidTokenError("No such account or the demo has ended");
  }

  return decoded;
};

// Blacklists a token until it expires. Only a token this server signed is
// listed, so a client cannot pick the key or its lifetime; an invalid or
// expired one needs no listing.
const invalidateJWT = async (token) => {
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return;
  }
  try {
    const ttl = decoded.exp - Math.floor(Date.now() / 1000);
    await redisClient.set(`blacklist:jti:${decoded.jti}`, "1", {
      EX: Math.min(Math.max(ttl, 1), MAX_TOKEN_LIFETIME),
    });
  } catch (error) {
    logger.error({ err: error }, "Error invalidating JWT");
  }
};

export {
  InvalidTokenError,
  signJWT,
  verifyJWT,
  invalidateJWT,
  revokeUserTokens,
};
