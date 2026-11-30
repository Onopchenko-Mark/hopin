import { createClient } from "redis";
import { logger } from "./logger.js";

// Created at import but not connected: server.js and the test setup call
// connectRedis() before the first command.
const redisClient = createClient({
  url: process.env.REDIS_URL || "redis://localhost:6379",
});

redisClient.on("error", (err) => logger.error({ err }, "Redis error"));
redisClient.on("end", () => logger.warn("Redis connection ended"));

export async function connectRedis() {
  if (!redisClient.isOpen) await redisClient.connect();
  return redisClient;
}

export default redisClient;
