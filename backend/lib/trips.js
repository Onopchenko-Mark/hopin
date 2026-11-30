import { io, userRoom } from "./socket.js";
import { SocketEvents } from "./socket-events.js";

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
