import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { memberSelect, prisma } from "./prisma.js";
import { closeGroupRoom, io, syncGroupRoom, userRoom } from "./socket.js";
import { SocketEvents } from "./socket-events.js";
import { HttpError } from "../utils/httpError.js";
import { logger } from "./logger.js";
import {
  activeTripSelect,
  announceCancelledTrip,
  cancelActiveTrip,
  forgetStopLocations,
  formatActiveTrip,
} from "./trips.js";

// Mapbox's driving profile routes through at most 25 coordinates. Every
// member adds up to two (where they are and where they are going), so 12
// members need at most 24.
export const MAX_ROUTE_COORDINATES = 25;
export const MAX_GROUP_SIZE = Math.floor(MAX_ROUTE_COORDINATES / 2);

// Longest-standing first
const memberOrder = [{ joinedGroupAt: "asc" }, { id: "asc" }];

export const groupInclude = {
  members: { select: memberSelect, orderBy: memberOrder },
  owner: { select: memberSelect },
  driver: { select: memberSelect },
  trips: { where: { status: "in_progress" }, select: activeTripSelect },
};

// The group as clients see it, with its trip in progress as activeTrip (or
// null) as viewerId sees it (see formatActiveTrip). Null if the group does
// not exist.
export async function findGroup(id, viewerId = null) {
  const group = await prisma.group.findUnique({
    where: { id },
    include: groupInclude,
  });
  if (!group) return null;
  const { trips, ...rest } = group;
  return { ...rest, activeTrip: formatActiveTrip(trips[0] ?? null, viewerId) };
}

// Join codes: 32 symbols without the look-alikes 0/O and 1/I, so 8 of them
// give about 10^12 codes. A collision fails the change with a 409 and the
// user retries.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const codePart = () =>
  Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(32)]).join("");
export const newGroupCode = () => `${codePart()}-${codePart()}`;

// Locks the group's row until the transaction ends, so changes to a group's
// members, owner and driver happen one at a time. Null if it does not exist.
export async function lockGroup(tx, groupId) {
  const [group] = await tx.$queryRaw`
    SELECT "ownerId", "driverId" FROM "Group" WHERE id = ${groupId} FOR UPDATE`;
  return group ?? null;
}

// What anyone outside a group hears about it, so that they cannot tell
// whether a code is in use
export const groupNotFound = () => new HttpError(404, "Group not found");

// Throws groupNotFound unless userId is in groupId
export async function assertMember(db, groupId, userId) {
  if (!(await db.user.count({ where: { id: userId, groupId } }))) {
    throw groupNotFound();
  }
}

// Locks the group inside tx (see lockGroup) and checks that userId drives it:
// a 403 with message for another member, a 404 for anyone else
export async function lockAsDriver(tx, groupId, userId, message) {
  const group = await lockGroup(tx, groupId);
  if (!group) throw groupNotFound();
  if (group.driverId === userId) return group;
  await assertMember(tx, groupId, userId);
  throw new HttpError(403, message);
}

// Locks the group inside tx (see lockGroup) and checks that userId owns it
// and is in it: a 403 with message for another member, a 404 for anyone else
export async function lockAsOwner(tx, groupId, userId, message) {
  const group = await lockGroup(tx, groupId);
  if (!group) throw groupNotFound();
  await assertMember(tx, groupId, userId);
  if (group.ownerId !== userId) throw new HttpError(403, message);
  return group;
}

// Takes userId out of groupId inside tx and clears their destination and last
// position, so neither lingers on into the next group. A driver who leaves
// takes the route with them and cancels the trip in progress; a rider who
// leaves stays on it, though their stops on it lose their locations. Outside
// a trip, a rider with a stop in the route takes the route with them too, as
// its stops show where they were and are going. The last member leaving
// deletes the group. An owner leaving other members behind must choose
// { action: "delete" } (everybody is removed) or
// { action: "transfer", newOwnerId }. When an account is deleted, choice
// "auto" hands the group to the longest-standing member that is not a demo
// account (else the longest-standing one) and "dissolve" deletes it; both
// return null if the user has already left (account deletion racing a
// leave). Returns what announceRemoval needs once the transaction has
// committed.
export async function removeMember(tx, groupId, userId, choice) {
  const auto = choice === "auto" || choice === "dissolve";
  const group = await lockGroup(tx, groupId);
  if (!group && !auto) throw groupNotFound();
  // Lock the members' rows too (Group then User, like everywhere else): a
  // destination update, which locks only the User row, then finishes first
  // or waits, so the destinationId read below is the one cleared and its
  // Place the one deleted
  await tx.$queryRaw`
    SELECT id FROM "User" WHERE "groupId" = ${groupId} ORDER BY id FOR UPDATE`;
  const members = await tx.user.findMany({
    where: { groupId },
    select: { id: true, name: true, destinationId: true, demoExpiresAt: true },
    orderBy: memberOrder,
  });
  const leaver = members.find((m) => m.id === userId);
  if (!leaver) {
    if (auto) return null;
    throw groupNotFound();
  }
  const others = members.filter((m) => m !== leaver);

  let newOwnerId = null;
  if (group.ownerId === userId && others.length > 0) {
    if (choice === "auto") {
      newOwnerId = (others.find((m) => !m.demoExpiresAt) ?? others[0]).id;
    } else if (choice?.action === "transfer") {
      newOwnerId = others.find((m) => m.id === choice.newOwnerId)?.id;
      if (!newOwnerId) {
        throw new HttpError(400, "newOwnerId must be another member");
      }
    } else if (choice !== "dissolve" && choice?.action !== "delete") {
      throw new HttpError(
        400,
        "Choose whether to hand the group to another member or delete it",
      );
    }
  }

  const deleted =
    others.length === 0 || (group.ownerId === userId && !newOwnerId);
  const removed = deleted ? members : [leaver];
  await tx.user.updateMany({
    where: { id: { in: removed.map((m) => m.id) } },
    data: {
      groupId: null,
      joinedGroupAt: null,
      destinationId: null,
      location: Prisma.DbNull,
    },
  });
  await tx.place.deleteMany({
    where: { id: { in: removed.map((m) => m.destinationId).filter(Boolean) } },
  });

  const wasDriver = group.driverId === userId;
  const cancelledTrip =
    wasDriver || deleted ? await cancelActiveTrip(tx, groupId) : null;
  let routeCleared = wasDriver;
  // A rider stays on the trip in progress, but their stops' locations go
  if (
    !deleted &&
    !wasDriver &&
    !(await forgetStopLocations(tx, groupId, userId))
  ) {
    const { route } = await tx.group.findUnique({
      where: { id: groupId },
      select: { route: true },
    });
    routeCleared = !!route?.checkpoints?.some((c) =>
      String(c?.id).startsWith(`${userId}:`),
    );
  }
  if (deleted) {
    await tx.group.delete({ where: { id: groupId } });
  } else if (newOwnerId || routeCleared) {
    await tx.group.update({
      where: { id: groupId },
      data: {
        ...(newOwnerId && { ownerId: newOwnerId }),
        ...(wasDriver && { driverId: null }),
        ...(routeCleared && { route: Prisma.DbNull }),
      },
    });
  }
  // Read under the lock: the new owner may delete their account right after
  const owner = newOwnerId
    ? await tx.user.findUnique({
        where: { id: newOwnerId },
        select: memberSelect,
      })
    : null;
  return {
    groupId,
    userId,
    name: leaver.name,
    deleted,
    wasDriver,
    newOwnerId,
    owner,
    cancelledTrip,
    routeCleared,
  };
}

// Broadcasts a committed removeMember; removed says the owner took the user
// out. The leaver's tabs hear MEMBER_LEFT too, and only then are their
// sockets moved out of the room, so they hear nothing of the group after it.
// A deletion names the user whose leaving deleted the group, so they are not
// told of their own action. Best effort: it never throws, so a failed
// broadcast cannot undo or interrupt what its caller does next.
export async function announceRemoval(removal, removed = false) {
  const { groupId, userId, name, deleted, wasDriver, owner, routeCleared } =
    removal;
  try {
    if (removal.cancelledTrip) {
      announceCancelledTrip(
        removal.cancelledTrip,
        deleted
          ? "The trip was cancelled because the group was deleted"
          : `The trip was cancelled because ${name} is no longer the driver`,
      );
    }
    if (deleted) {
      io.to(groupId).emit(SocketEvents.GROUP_DELETED, {
        userId,
        message: "The group was deleted",
      });
      closeGroupRoom(groupId);
      return;
    }
    io.to([groupId, userRoom(userId)]).emit(SocketEvents.MEMBER_LEFT, {
      userId,
      username: name,
      ...(removed && { removed }),
    });
    // The members still hear the rest if this fails
    await syncGroupRoom(userId).catch((err) =>
      logger.error({ err }, "Error moving a leaver out of the group room"),
    );
    if (owner) {
      io.to(groupId).emit(SocketEvents.OWNER_CHANGED, {
        owner,
        message: `${owner.name} now owns the group`,
      });
    }
    if (wasDriver) {
      io.to(groupId).emit(SocketEvents.DRIVER_CHANGED, {
        driver: null,
        message: `${name} is no longer the driver`,
      });
    }
    if (routeCleared) {
      io.to(groupId).emit(SocketEvents.ROUTE_UPDATED, { route: null });
    }
  } catch (err) {
    logger.error({ err }, "Error announcing member removal");
  }
}

// The public fields each kind of update changes
const broadcastFields = {
  locationUpdate: { location: true },
  destinationUpdate: { destination: memberSelect.destination },
  profileUpdate: { name: true, avatar: true },
  supporterUpdate: { isSupporter: true },
};

// Sends the fields the update changed (never the email) to the user's group
// and to the user's own tabs, which are in no group room outside a group.
// Only those fields: a broadcast read before another update's commit may be
// sent after it, and must not roll that update's fields back.
export const broadcastUserUpdate = async (userId, updateType) => {
  const fields = broadcastFields[updateType];
  if (!fields) {
    logger.error({ updateType }, "Unknown user update type");
    return;
  }
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, groupId: true, ...fields },
    });

    if (user) {
      const { groupId, ...safeUser } = user;
      // Each socket gets it once, even when in both rooms
      const rooms = [userRoom(userId), groupId].filter(Boolean);
      io.to(rooms).emit(SocketEvents.MEMBER_UPDATED, {
        user: safeUser,
        updateType,
        timestamp: new Date().toISOString(),
      });
    }
  } catch (error) {
    logger.error({ err: error }, "Error broadcasting user update");
  }
};
