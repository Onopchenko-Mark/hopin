import { Server as SocketServer } from "socket.io";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma.js";
import { SocketEvents } from "./socket-events.js";
import { blacklistToken } from "../middleware/auth.js";
import { verifyJWT } from "../utils/jwt.js";
import { logger } from "./logger.js";

// Set by setupSocketServer; controllers emit through it.
export let io;

// Every socket of a user sits in this room, so one call reaches all their tabs
export const userRoom = (userId) => `user:${userId}`;

// Moves all of a user's sockets out of their current group room and into
// groupId (or into none when groupId is null). Room membership is decided
// here on the server only; clients cannot join rooms themselves.
export async function setGroupRoom(userId, groupId) {
  const sockets = await io.in(userRoom(userId)).fetchSockets();
  for (const socket of sockets) {
    for (const room of socket.rooms) {
      if (room !== socket.id && room !== userRoom(userId)) socket.leave(room);
    }
    if (groupId) socket.join(groupId);
  }
}

// Empties a deleted group's room
export const closeGroupRoom = (groupId) => io.in(groupId).socketsLeave(groupId);

// Closes the sockets that were opened with a token that is now revoked,
// first sending them event (if given) to say why. Packets on a connection
// arrive in order, so the event comes before the disconnect.
export async function disconnectToken(token, event) {
  const { id, jti } = jwt.decode(token) ?? {};
  if (!jti) return;
  const sockets = await io.in(userRoom(id)).fetchSockets();
  for (const socket of sockets) {
    if (socket.data.jti !== jti) continue;
    if (event) socket.emit(event);
    socket.disconnect(true);
  }
}

// Closes every socket of a user, e.g. when the account is deleted
export const disconnectUser = (userId) =>
  io.in(userRoom(userId)).disconnectSockets(true);

// A driver's heading is relayed at most this often per socket
export const HEADING_INTERVAL_MS = 200;

// Wraps a handler so a bad payload or a failed query is logged instead of
// becoming an unhandled rejection that takes the process down.
const safe =
  (event, handler) =>
  async (...args) => {
    try {
      await handler(...args);
    } catch (err) {
      logger.error({ err, event }, "Socket handler failed");
    }
  };

// Attaches Socket.IO to an http server (the real one in server.js, an
// ephemeral one in tests) and returns it.
export const setupSocketServer = (server) => {
  io = new SocketServer(server, {
    cors: {
      origin: process.env.CLIENT_URI,
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Same checks as REST (revocation, token type and jti), plus the account
  // must still exist.
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) {
      return next(new Error("Authentication token missing"));
    }
    try {
      if (await blacklistToken.isBlacklisted(token)) throw new Error("revoked");
      const claims = await verifyJWT(token, false);
      const user = await prisma.user.findUnique({
        where: { id: claims.id },
        select: { id: true, groupId: true },
      });
      if (!user) throw new Error("user not found");
      const { jti, exp } = claims;
      socket.data = { userId: user.id, groupId: user.groupId, jti, exp };
      next();
    } catch {
      next(new Error("Authentication error"));
    }
  });

  io.on("connection", (socket) => {
    const { userId, groupId, exp } = socket.data;
    socket.join(userRoom(userId));
    if (groupId) socket.join(groupId);

    // The token is checked once per connection, so end it when it expires
    const expiry = setTimeout(
      () => socket.disconnect(true),
      exp * 1000 - Date.now(),
    );

    // Degrees clockwise from north, relayed from the group's current driver
    // only. The group comes from the database, not from the token or client.
    let lastHeadingAt = 0;
    socket.on(
      SocketEvents.UPDATE_HEADING,
      safe(SocketEvents.UPDATE_HEADING, async (payload) => {
        const heading = payload?.heading;
        if (typeof heading !== "number" || !(heading >= 0 && heading < 360)) {
          return;
        }
        const now = Date.now();
        if (now - lastHeadingAt < HEADING_INTERVAL_MS) return;
        lastHeadingAt = now;
        const group = await prisma.group.findUnique({
          where: { driverId: userId },
          select: { id: true },
        });
        if (!group) return;
        socket.to(group.id).emit(SocketEvents.DRIVER_HEADING_UPDATED, {
          userId,
          heading,
        });
      }),
    );

    socket.on("disconnect", () => clearTimeout(expiry));
  });

  return io;
};
