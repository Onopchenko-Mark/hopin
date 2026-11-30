import { createClient } from "redis";

const redisClient = createClient({
  url: process.env.REDIS_URL || "redis://localhost:6379",
});

redisClient.on("error", (err) => console.error("Redis error:", err));
redisClient.on("end", () => console.error("Redis connection ended"));

(async () => {
  await redisClient.connect();
  console.log("Redis client connected and ready");
})();

export default redisClient;
