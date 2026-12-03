import "dotenv/config";
import "./lib/env.js";
import http from "http";
import { createApp } from "./app.js";
import { connectRedis } from "./lib/redis.js";
import { setupSocketServer } from "./lib/socket.js";
import { logger } from "./lib/logger.js";
import { startDemoSweeper } from "./lib/demo.js";
import { startAvatarSweeper } from "./lib/avatars.js";

const PORT = process.env.PORT || 8080;

// Backstop: a stray rejection is logged instead of killing every connection
process.on("unhandledRejection", (err) => {
  logger.error({ err }, "Unhandled rejection");
});

await connectRedis();
logger.info("Redis connected");

const server = http.createServer(createApp());
const io = setupSocketServer(server);
startDemoSweeper();
startAvatarSweeper();

server.listen(PORT, "0.0.0.0", () => {
  logger.info(`HTTP server on http://localhost:${PORT}`);
});

// `docker stop` sends SIGTERM, which Node ignores as a container's PID 1
// unless it is handled, so Docker would kill the server after 10 seconds.
// Close the sockets and the HTTP server, letting requests in flight finish.
process.once("SIGTERM", () => {
  logger.info("SIGTERM received, shutting down");
  io.close(() => process.exit(0));
});
