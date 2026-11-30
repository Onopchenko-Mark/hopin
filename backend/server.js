import "dotenv/config";
import "./lib/env.js";
import http from "http";
import { createApp } from "./app.js";
import { connectRedis } from "./lib/redis.js";
import { setupSocketServer } from "./lib/socket.js";
import { logger } from "./lib/logger.js";

const PORT = process.env.PORT || 8080;

// Backstop: a stray rejection is logged instead of killing every connection
process.on("unhandledRejection", (err) => {
  logger.error({ err }, "Unhandled rejection");
});

await connectRedis();
logger.info("Redis connected");

const server = http.createServer(createApp());
setupSocketServer(server);

server.listen(PORT, "0.0.0.0", () => {
  logger.info(`HTTP server on http://localhost:${PORT}`);
});
