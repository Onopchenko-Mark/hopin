import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import redisClient from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";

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
      ? 7 * 24 * 60 * 60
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

  // The jti is also listed under the user, scored by when it expires, so
  // revokeUserTokens can end every session of the account. Entries that have
  // expired are dropped here, so the list of an account in use stays short.
  const now = Math.floor(Date.now() / 1000);
  await redisClient
    .multi()
    .set(`jti:${jti}`, "1", { EX: expireAfter })
    .zRemRangeByScore(userTokensKey(userId), "-inf", now)
    .zAdd(userTokensKey(userId), { score: now + expireAfter, value: jti })
    .expire(userTokensKey(userId), 7 * 24 * 60 * 60)
    .exec();

  return token;
};

const userTokensKey = (userId) => `user-tokens:${userId}`;

// Invalidates every token issued to the user, on every device
const revokeUserTokens = async (userId) => {
  const jtis = await redisClient.zRange(userTokensKey(userId), 0, -1);
  await redisClient.del([
    ...jtis.map((jti) => `jti:${jti}`),
    userTokensKey(userId),
  ]);
};

// Verify JWT token
const verifyJWT = async (token, isRefresh = false) => {
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Verify token type matches expected
    if (decoded.type !== (isRefresh ? "refresh" : "access")) {
      throw new Error("Invalid token type");
    }

    const jtiExists = await redisClient.exists(`jti:${decoded.jti}`);
    if (!jtiExists) {
      throw new Error("Invalid or revoked token");
    }

    // A demo ends when its time is up, even before the sweep deletes it
    if (
      decoded.demo &&
      !(await prisma.user.count({
        where: { id: decoded.id, demoExpiresAt: { gt: new Date() } },
      }))
    ) {
      throw new Error("The demo has ended");
    }

    return decoded;
  } catch {
    throw new Error("Invalid or expired token");
  }
};

const invalidateJWT = async (token) => {
  try {
    const decoded = jwt.decode(token);
    if (decoded?.jti) {
      // Add to blacklist in Redis
      const ttl = decoded.exp - Math.floor(Date.now() / 1000);
      await redisClient.set(`blacklist:jti:${decoded.jti}`, "1", {
        EX: ttl > 0 ? ttl : 1,
      });
    }
  } catch (error) {
    logger.error({ err: error }, "Error invalidating JWT");
  }
};

export { signJWT, verifyJWT, invalidateJWT, revokeUserTokens };
