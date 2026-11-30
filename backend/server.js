import "dotenv/config";
import "./lib/env.js";
import http from "http";
import { createApp } from "./app.js";
import { connectRedis } from "./lib/redis.js";
import { setupSocketServer } from "./lib/socket.js";

const PORT = process.env.PORT || 8080;

// Backstop: a stray rejection is logged instead of killing every connection
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err);
});

await connectRedis();
console.log("Redis client connected and ready");

const server = http.createServer(createApp());
setupSocketServer(server);

server.listen(PORT, "0.0.0.0", (err) => {
  if (err) console.log(err);
  else console.log("HTTP server on http://localhost:%s", PORT);
});
