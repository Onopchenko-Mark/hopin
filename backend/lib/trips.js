import { randomUUID } from "node:crypto";
import { io, userRoom } from "./socket.js";
import { SocketEvents } from "./socket-events.js";
import { HttpError } from "../utils/httpError.js";

// Names come from the live account, so a deleted one shows as this
export const DELETED_USER = "Deleted user";

export const participantSelect = {
  id: true,
  isDriver: true,
  removed: true,
  shareCents: true,
  shareStatus: true,
  user: { select: { id: true, name: true, avatar: true, color: true } },
};

// What the group's members see of a trip in progress
export const activeTripSelect = {
  id: true,
  startedAt: true,
  participants: { select: participantSelect },
};

export const formatParticipant = ({
  user,
  shareCents,
  shareStatus,
  ...rest
}) => ({
  ...rest,
  userId: user?.id ?? null,
  name: user?.name ?? DELETED_USER,
  avatar: user?.avatar ?? null,
  color: user?.color ?? null,
  share:
    shareCents == null
      ? null
      : { amountCents: shareCents, status: shareStatus },
});

export const formatActiveTrip = (trip) =>
  trip && {
    ...trip,
    participants: trip.participants.map(formatParticipant),
  };

// Deletes the group's trip in progress inside tx. Returns what
// announceCancelledTrip needs, or null if there was none.
export async function cancelActiveTrip(tx, groupId) {
  const trip = await tx.trip.findFirst({
    where: { groupId, status: "in_progress" },
    select: { id: true, participants: { select: { userId: true } } },
  });
  if (!trip) return null;
  await tx.trip.delete({ where: { id: trip.id } });
  return {
    groupId,
    tripId: trip.id,
    userIds: trip.participants.map((p) => p.userId).filter(Boolean),
  };
}

// Tells the group and every participant, including those who have left it.
// A socket in several of the rooms gets the event once.
export const emitToTrip = (groupId, userIds, event, payload) =>
  io
    .to([groupId, ...userIds.map(userRoom)].filter(Boolean))
    .emit(event, payload);

export const announceCancelledTrip = ({ groupId, tripId, userIds }, message) =>
  emitToTrip(groupId, userIds, SocketEvents.TRIP_CANCELLED, {
    tripId,
    message,
  });

// Freezes the route's stops and the trip's participants: the driver and every
// member with a stop. A checkpoint id is "<userId>:pickup" or
// "<userId>:dropoff"; any other stop is nobody's. A pickup is labelled with
// its participant's live name, so only other stops keep theirs.
export function snapshotRoute(route, driverId, memberIds) {
  const participantIds = new Map([[driverId, randomUUID()]]);
  const stops = route.checkpoints.map(({ id, name }) => {
    const [, userId, kind] = id.match(/^(.+):(pickup|dropoff)$/) ?? [];
    if (!memberIds.includes(userId)) {
      return { participantId: null, kind: null, name };
    }
    if (!participantIds.has(userId)) participantIds.set(userId, randomUUID());
    const participantId = participantIds.get(userId);
    return { participantId, kind, name: kind === "pickup" ? null : name };
  });
  if (participantIds.size < 2) {
    throw new HttpError(409, "No other member has a stop on the route");
  }
  const indexOf = (participantId, kind) =>
    stops.findIndex(
      (s) => s.participantId === participantId && s.kind === kind,
    );
  for (const id of participantIds.values()) {
    const dropoff = indexOf(id, "dropoff");
    if (dropoff !== -1 && indexOf(id, "pickup") > dropoff) {
      throw new HttpError(
        409,
        "Every member must be picked up before their drop-off. Reorder the route first.",
      );
    }
  }
  const legMeters = route.legs.map(Math.round);
  return {
    stops,
    legMeters,
    totalMeters: legMeters.reduce((a, b) => a + b, 0),
    participants: {
      create: [...participantIds].map(([userId, id]) => ({
        id,
        userId,
        isDriver: userId === driverId,
      })),
    },
  };
}
