import http from "node:http";
import bcrypt from "bcrypt";
import { io as ioClient } from "socket.io-client";
import { vi } from "vitest";
import { createApp } from "../app.js";
import { setupSocketServer } from "../lib/socket.js";
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import { signJWT } from "../utils/jwt.js";

export const TEST_PASSWORD = "Password123!";

let userCount = 0;

// Inserts a user and issues an access token the same way signin does.
export async function createUser({ name = "Test User", email } = {}) {
  userCount += 1;
  const user = await prisma.user.create({
    data: {
      name,
      email: email ?? `user${userCount}@example.com`,
      password: await bcrypt.hash(TEST_PASSWORD, 4),
      color: "#3366ff",
    },
  });
  const token = await signJWT(user.id, user.email);
  return { user, token };
}

// Makes Redis fail the lookups of issued tokens as in an outage, leaving
// every other read alone. vi.restoreAllMocks() ends it.
export function failTokenLookups() {
  const get = redisClient.get.bind(redisClient);
  vi.spyOn(redisClient, "get").mockImplementation((key) =>
    key.startsWith("jti:")
      ? Promise.reject(new Error("Socket closed unexpectedly"))
      : get(key),
  );
}

// Starts the app with Socket.IO on an ephemeral port. Pass `server` to
// Supertest and the whole result to connectSocket; call close() in afterAll.
export async function startServer() {
  const server = http.createServer(createApp());
  const io = setupSocketServer(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    io,
    url,
    close: () => new Promise((resolve) => io.close(resolve)),
  };
}

// Connects like the frontend's SocketStore. The server's connection handler
// is synchronous, so by the time "connect" fires the socket is in its rooms.
// Rejects with the server's error if the handshake is refused.
export async function connectSocket({ url }, token) {
  const socket = ioClient(url, {
    auth: token ? { token } : {},
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
  });
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", (err) => {
      socket.close();
      reject(err);
    });
  });
  return socket;
}

// Encodes [lng, lat] points like the Mapbox Directions API does with
// geometries=polyline6
export function encodePolyline6(points) {
  let out = "";
  let prev = [0, 0];
  for (const [lng, lat] of points) {
    const cur = [Math.round(lat * 1e6), Math.round(lng * 1e6)];
    for (const delta of [cur[0] - prev[0], cur[1] - prev[1]]) {
      let value = delta < 0 ? ~(delta << 1) : delta << 1;
      for (; value >= 0x20; value >>= 5) {
        out += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      }
      out += String.fromCharCode(value + 63);
    }
    prev = cur;
  }
  return out;
}

// The code people join groupId with
export const joinCodeOf = async (groupId) =>
  (
    await prisma.group.findUnique({
      where: { id: groupId },
      select: { joinCode: true },
    })
  ).joinCode;
