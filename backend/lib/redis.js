import { createClient } from "redis";

// Created at import but not connected: server.js and the test setup call
// connectRedis() before the first command.
const redisClient = createClient({
  url: process.env.REDIS_URL || "redis://localhost:6379",
});

redisClient.on("error", (err) => console.error("Redis error:", err));
redisClient.on("end", () => console.error("Redis connection ended"));

export async function connectRedis() {
  if (!redisClient.isOpen) await redisClient.connect();
  return redisClient;
}

export default redisClient;
