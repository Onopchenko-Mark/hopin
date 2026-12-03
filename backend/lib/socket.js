import { Server as SocketServer } from "socket.io";
import jwt from "jsonwebtoken";
import { prisma } from "./prisma.js";
import { SocketEvents } from "./socket-events.js";
import { blacklistToken } from "../middleware/auth.js";
import { InvalidTokenError, verifyJWT } from "../utils/jwt.js";
import { logger } from "./logger.js";

// Set by setupSocketServer; controllers emit through it.
export let io;

// Every socket of a user sits in this room, so one call reaches all their tabs
export const userRoom = (userId) => `user:${userId}`;

// Leaves every group room but groupId, and joins that (none when null)
const putInGroup = (socket, userId, groupId) => {
  for (const room of socket.rooms) {
    if (![socket.id, userRoom(userId), groupId].includes(room)) {
      socket.leave(room);
    }
  }
  if (groupId) socket.join(groupId);
};

// Per user, the last room sync queued
const roomSyncs = new Map();

// Puts all of a user's sockets into the room of the group the database says
// they are in, or into none, and closes them if the account is gone. Syncs
// for one user run one at a time and each reads the database afresh, so the
// last one reflects the last commit whatever order racing requests finish
// in. Room membership is decided here on the server only; clients cannot
// join rooms themselves.
export function syncGroupRoom(userId) {
  const run = (roomSyncs.get(userId) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { groupId: true },
      });
      const sockets = await io.in(userRoom(userId)).fetchSockets();
      for (const socket of sockets) {
        if (user) putInGroup(socket, userId, user.groupId);
        else socket.disconnect(true);
      }
    });
  roomSyncs.set(userId, run);
  const done = () => {
    if (roomSyncs.get(userId) === run) roomSyncs.delete(userId);
  };
  run.then(done, done);
  return run;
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

// A driver's heading is relayed at most this often per user, across all
// their sockets
export const HEADING_INTERVAL_MS = 200;
// One socket per tab, so this is plenty; without a cap one token could open
// any number and multiply what each may send
export const MAX_SOCKETS_PER_USER = 10;

// Open sockets and the last relayed heading per user. In memory, as there is
// one backend process; more would need these in Redis.
const socketCounts = new Map();
const lastHeadingByUser = new Map();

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

  // Same checks as REST (revocation, token type, jti and a live account),
  // and the account's group is loaded with it
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) {
      return next(new Error("Authentication token missing"));
    }
    try {
      if (await blacklistToken.isBlacklisted(token)) {
        throw new InvalidTokenError("revoked");
      }
      const claims = await verifyJWT(token, false);
      const user = await prisma.user.findUnique({
        where: { id: claims.id },
        select: { id: true, groupId: true },
      });
      if (!user) throw new InvalidTokenError("user not found");
      const { jti, exp } = claims;
      socket.data = { userId: user.id, groupId: user.groupId, jti, exp };
    } catch (err) {
      if (err instanceof InvalidTokenError) {
        return next(new Error("Authentication error"));
      }
      logger.error({ err }, "Socket handshake failed");
      return next(new Error("Server error"));
    }
    // Counted with no await in between, so parallel handshakes cannot pass
    // the cap. A client gone meanwhile never connects, so is not counted.
    const { userId } = socket.data;
    const open = socketCounts.get(userId) ?? 0;
    if (open >= MAX_SOCKETS_PER_USER) {
      return next(new Error("Too many connections"));
    }
    if (socket.conn.readyState !== "open") return next(new Error("Closed"));
    socketCounts.set(userId, open + 1);
    next();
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

    // The handshake read groupId before a room sync could see this socket,
    // so a join or leave that committed in between was missed. Sync again.
    syncGroupRoom(userId).catch((err) =>
      logger.error({ err }, "Socket group room sync failed"),
    );

    // Degrees clockwise from north, relayed from the group's current driver
    // only. The group comes from the database, not from the token or client.
    socket.on(
      SocketEvents.UPDATE_HEADING,
      safe(SocketEvents.UPDATE_HEADING, async (payload) => {
        const heading = payload?.heading;
        if (typeof heading !== "number" || !(heading >= 0 && heading < 360)) {
          return;
        }
        // In no group (only its own and the user's room): nobody to tell
        if (socket.rooms.size <= 2) return;
        const now = Date.now();
        if (now - (lastHeadingByUser.get(userId) ?? 0) < HEADING_INTERVAL_MS) {
          return;
        }
        lastHeadingByUser.set(userId, now);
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

    socket.on("disconnect", () => {
      clearTimeout(expiry);
      const open = socketCounts.get(userId) - 1;
      if (open > 0) return socketCounts.set(userId, open);
      socketCounts.delete(userId);
      lastHeadingByUser.delete(userId);
    });
  });

  return io;
};
