import { randomUUID } from "node:crypto";
import { io, syncGroupRoom, userRoom } from "../lib/socket.js";
import { SocketEvents } from "../lib/socket-events.js";
import { Prisma, prisma } from "../lib/prisma.js";
import {
  MAX_GROUP_SIZE,
  announceRemoval,
  findGroup,
  groupNotFound,
  lockAsDriver,
  lockAsOwner,
  lockGroup,
  newGroupCode,
  removeMember,
} from "../lib/groups.js";
import {
  announceCancelledTrip,
  cancelActiveTrip,
  emitActiveTrip,
  rerouteTrip,
  stopOwner,
} from "../lib/trips.js";
import { DEMO_START } from "../lib/demo.js";
import { markFailed } from "../middleware/rate-limit.js";
import { HttpError } from "../utils/httpError.js";

// Every handler changes state in one transaction and broadcasts only after it
// has committed, so clients never hear about a change that was rolled back.

// Puts userId into groupId inside tx, unless they are in a group already. A
// destination is only set inside a group, so one left from before (stored
// before that was enforced) is deleted rather than shown to the new group.
// Leaving forgets a demo visitor's position like anybody's, so they get the
// demo's starting point back.
async function enterGroup(tx, userId, groupId, demo) {
  const { count } = await tx.user.updateMany({
    where: { id: userId, groupId: null },
    data: {
      groupId,
      joinedGroupAt: new Date(),
      ...(demo && { location: DEMO_START }),
    },
  });
  if (count === 0) {
    throw new HttpError(409, "You are already in a group. Leave it first.");
  }
  await tx.place.deleteMany({ where: { destinationOf: { id: userId } } });
}

// The group after a committed change. A concurrent request can delete it
// before this read; that is a 409, not a 404, so a join does not count it as
// a wrong code. viewerId as in findGroup.
async function findGroupAfterCommit(groupId, viewerId = null) {
  const group = await findGroup(groupId, viewerId);
  if (!group) throw new HttpError(409, "The group was deleted");
  return group;
}

// The id is not the join code, so a page URL lets nobody join
export const createGroup = async (req, res) => {
  const userId = req.user.id;
  const groupId = randomUUID();
  await prisma.$transaction(async (tx) => {
    // Owners are in their group, so without this they would hit the
    // unique ownerId below and get a generic conflict message
    if (
      await tx.user.count({ where: { id: userId, groupId: { not: null } } })
    ) {
      throw new HttpError(409, "You are already in a group. Leave it first.");
    }
    // ownerId is unique, so a parallel create by the same user fails here
    await tx.group.create({
      data: { id: groupId, joinCode: newGroupCode(), ownerId: userId },
    });
    await enterGroup(tx, userId, groupId, req.user.demo);
  });
  await syncGroupRoom(userId);
  // The user's other tabs show the group too
  io.to(userRoom(userId)).emit(SocketEvents.GROUP_JOINED, { groupId });
  res.status(201).json(await findGroupAfterCommit(groupId));
};

export const joinGroup = async (req, res) => {
  const userId = req.user.id;
  const groupId = await prisma.$transaction(async (tx) => {
    // People type codes in any case (and codes from before newGroupCode()
    // are lowercase). Locks the row like lockGroup.
    const [group] = await tx.$queryRaw`
      SELECT id FROM "Group" WHERE upper("joinCode") = upper(${req.params.code})
      FOR UPDATE`;
    if (!group) {
      // Wrong codes count toward the rate limit, so codes cannot be guessed
      markFailed(req);
      throw new HttpError(404, "Group not found");
    }
    const members = await tx.user.count({ where: { groupId: group.id } });
    if (members >= MAX_GROUP_SIZE) {
      throw new HttpError(409, "This group is full");
    }
    await enterGroup(tx, userId, group.id, req.user.demo);
    return group.id;
  });
  const group = await findGroupAfterCommit(groupId);
  // Tell the existing members, then move the joiner's sockets into the room
  // and tell them, so the joiner's other tabs show the group too. A leave
  // racing the join may have taken the joiner out again already.
  const joined = group.members.find((m) => m.id === userId);
  if (joined) io.to(groupId).emit(SocketEvents.NEW_MEMBER, { user: joined });
  await syncGroupRoom(userId);
  if (joined) {
    io.to(userRoom(userId)).emit(SocketEvents.GROUP_JOINED, { groupId });
  }
  res.status(200).json(group);
};

// The body is the owner's choice when other members stay behind:
// { action: "delete" } or { action: "transfer", newOwnerId }
export const leaveGroup = async (req, res) => {
  const removal = await prisma.$transaction((tx) =>
    removeMember(tx, req.params.id, req.user.id, req.body),
  );
  await announceRemoval(removal);
  res.status(200).json({
    message: "Successfully left the group",
    groupDeleted: removal.deleted,
    newOwnerId: removal.newOwnerId,
  });
};

// The owner takes another member out of the group, as if they had left, and
// their tabs go home
export const removeGroupMember = async (req, res) => {
  const { id: groupId, userId } = req.params;
  const removal = await prisma.$transaction(async (tx) => {
    await lockAsOwner(
      tx,
      groupId,
      req.user.id,
      "Only the owner can remove members",
    );
    if (userId === req.user.id) {
      throw new HttpError(400, "Leave the group instead");
    }
    // Joins and leaves wait for the group's lock, so this holds
    if (!(await tx.user.count({ where: { id: userId, groupId } }))) {
      throw new HttpError(404, "That user is not in this group");
    }
    return removeMember(tx, groupId, userId);
  });
  await announceRemoval(removal, true);
  res.status(200).json(await findGroupAfterCommit(groupId, req.user.id));
};

// The owner replaces the join code; the old one stops working at once
export const newJoinCode = async (req, res) => {
  const { id: groupId } = req.params;
  const joinCode = newGroupCode();
  await prisma.$transaction(async (tx) => {
    await lockAsOwner(
      tx,
      groupId,
      req.user.id,
      "Only the owner can change the code",
    );
    await tx.group.update({ where: { id: groupId }, data: { joinCode } });
  });
  io.to(groupId).emit(SocketEvents.JOIN_CODE_CHANGED, { joinCode });
  res.status(200).json(await findGroupAfterCommit(groupId, req.user.id));
};

export const getGroup = async (req, res) => {
  const group = await findGroup(req.params.id, req.user.id);
  if (!group?.members.some((m) => m.id === req.user.id)) {
    throw groupNotFound();
  }
  res.status(200).json(group);
};

export const becomeDriver = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;
  await prisma.$transaction(async (tx) => {
    // The lock makes a member who is leaving right now wait or fail here
    if (!(await lockGroup(tx, groupId))) throw groupNotFound();
    const { count } = await tx.group.updateMany({
      where: {
        id: groupId,
        driverId: null,
        members: { some: { id: userId } },
      },
      data: { driverId: userId },
    });
    if (count === 0) {
      const isMember = await tx.user.count({
        where: { id: userId, groupId },
      });
      throw isMember
        ? new HttpError(409, "Group already has a driver")
        : groupNotFound();
    }
  });
  const group = await findGroupAfterCommit(groupId);
  // Unless they gave it up again right away, which was announced already
  if (group.driver?.id !== userId) {
    throw new HttpError(409, "You are no longer the driver");
  }
  io.to(groupId).emit(SocketEvents.DRIVER_CHANGED, {
    driver: group.driver,
    message: `${group.driver.name} is now the driver`,
  });
  res.status(200).json(group);
};

// The route belongs to the driver, so it goes with them, and so does the trip
// in progress
export const unbecomeDriver = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;
  const { cancelledTrip, name } = await prisma.$transaction(async (tx) => {
    await lockAsDriver(
      tx,
      groupId,
      userId,
      "You are not the driver of this group",
    );
    await tx.group.update({
      where: { id: groupId },
      data: { driverId: null, route: Prisma.DbNull },
    });
    const { name } = await tx.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    return { cancelledTrip: await cancelActiveTrip(tx, groupId), name };
  });
  // Riders hear this in their own rooms too, even if the group is gone now
  if (cancelledTrip) {
    announceCancelledTrip(
      cancelledTrip,
      `The trip was cancelled because ${name} is no longer the driver`,
    );
  }
  const group = await findGroupAfterCommit(groupId);
  io.to(groupId).emit(SocketEvents.DRIVER_CHANGED, {
    driver: null,
    message: `${name} is no longer the driver`,
  });
  io.to(groupId).emit(SocketEvents.ROUTE_UPDATED, { route: null });
  res.status(200).json(group);
};

// drivenMeters only applies to the trip in progress
const storedRoute = ({ geometry, distance, duration, legs, checkpoints }) => ({
  geometry,
  distance,
  duration,
  legs,
  checkpoints,
});

// Sets the route the router has validated (only the fields clients read), or
// clears it when that is null. Only the driver may. During a trip the route
// is what is left of it and replaces the trip's stops not done yet (see
// rerouteTrip), with drivenMeters the distance since the last stop done.
export const updateGroupRoute = async (req, res) => {
  const { id: groupId } = req.params;
  const route = req.body;
  await prisma.$transaction(async (tx) => {
    await lockAsDriver(
      tx,
      groupId,
      req.user.id,
      "Only the driver can change the route",
    );
    const trip = await tx.trip.findFirst({
      where: { groupId, status: "in_progress" },
      select: {
        id: true,
        stops: true,
        legMeters: true,
        doneStops: true,
        startLocation: true,
        participants: { select: { id: true, userId: true, isDriver: true } },
      },
    });
    const members = await tx.user.findMany({
      where: { groupId },
      select: { id: true },
    });
    const memberIds = members.map((m) => m.id);
    if (trip) {
      await tx.trip.update({
        where: { id: trip.id },
        data: {
          ...rerouteTrip(trip, route, memberIds),
          revision: { increment: 1 },
        },
      });
    } else if (
      // Planned before somebody left: it would keep where they were and
      // are going, which leaving took out of the route
      route?.checkpoints.some(({ id }) => {
        const owner = stopOwner(id);
        return owner && !memberIds.includes(owner);
      })
    ) {
      throw new HttpError(
        409,
        "Somebody on this route has left the group. Update the route again.",
      );
    }
    await tx.group.update({
      where: { id: groupId },
      data: { route: route ? storedRoute(route) : Prisma.DbNull },
    });
  });
  const group = await findGroupAfterCommit(groupId, req.user.id);
  io.to(groupId).emit(SocketEvents.ROUTE_UPDATED, { route: group.route });
  if (group.activeTrip) {
    emitActiveTrip(
      groupId,
      req.user.id,
      SocketEvents.TRIP_UPDATED,
      group.activeTrip,
    );
  }
  res.status(200).json(group);
};
