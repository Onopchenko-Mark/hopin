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

// What the group's members see of a trip in progress: its stops and how many
// are done show where it is at
export const activeTripSelect = {
  id: true,
  startedAt: true,
  stops: true,
  doneStops: true,
  startLocation: true,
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

// A trip's stops without their locations, which may be of members who have
// left: they are not shown, nor kept once the trip is over
export const withoutLocations = (stops) =>
  stops.map(({ id, participantId, kind, name }) => ({
    id,
    participantId,
    kind,
    name,
  }));

// Changing the route during the trip needs only resumeFrom of the locations:
// the last stop done, or the start
export const formatActiveTrip = (trip) => {
  if (!trip) return trip;
  const { stops, doneStops, startLocation, participants, ...rest } = trip;
  return {
    ...rest,
    stops: withoutLocations(stops),
    doneStops,
    resumeFrom:
      (doneStops > 0 ? stops[doneStops - 1].location : startLocation) ?? null,
    participants: participants.map(formatParticipant),
  };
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

// The trip's stops for route checkpoints. A checkpoint id is
// "<userId>:pickup" or "<userId>:dropoff"; any other stop, or one of somebody
// not in the group, is nobody's. participantIds maps each user on the trip to
// their participant id and gains the members who are not on it yet. A pickup
// is labelled with its participant's live name, so only other stops keep
// theirs.
function toStops(checkpoints, memberIds, participantIds) {
  return checkpoints.map(({ id, name, location }) => {
    const [, userId, kind] = id.match(/^(.+):(pickup|dropoff)$/) ?? [];
    if (!memberIds.includes(userId)) {
      return { id, participantId: null, kind: null, name, location };
    }
    if (!participantIds.has(userId)) participantIds.set(userId, randomUUID());
    const participantId = participantIds.get(userId);
    const label = kind === "pickup" ? null : name;
    return { id, participantId, kind, name: label, location };
  });
}

function checkPickupsFirst(stops) {
  const indexOf = (participantId, kind) =>
    stops.findIndex(
      (s) => s.participantId === participantId && s.kind === kind,
    );
  for (const { participantId } of stops) {
    const dropoff = indexOf(participantId, "dropoff");
    if (
      participantId &&
      dropoff !== -1 &&
      indexOf(participantId, "pickup") > dropoff
    ) {
      throw new HttpError(
        409,
        "Every member must be picked up before their drop-off. Reorder the route first.",
      );
    }
  }
}

const sum = (meters) => meters.reduce((a, b) => a + b, 0);
// A route's legs total at most 24 * 20,000 km, but a trip's grow with every
// change of route. At most a cent per meter, this keeps the cents within the
// database's 32-bit integers.
const MAX_TRIP_METERS = 1_000_000_000;

// Freezes the route's stops and the trip's participants: the driver and every
// member with a stop. The driver may be alone on it. driverLocation is where
// the driver is, the start when the route starts at them.
export function snapshotRoute(route, driverId, memberIds, driverLocation) {
  const participantIds = new Map([[driverId, randomUUID()]]);
  const stops = toStops(route.checkpoints, memberIds, participantIds);
  checkPickupsFirst(stops);
  const legMeters = route.legs.map(Math.round);
  const startsAtDriver = legMeters.length === stops.length;
  return {
    stops,
    legMeters,
    totalMeters: sum(legMeters),
    startLocation: (startsAtDriver && driverLocation) || undefined,
    participants: {
      create: [...participantIds].map(([userId, id]) => ({
        id,
        userId,
        isDriver: userId === driverId,
      })),
    },
  };
}

// The trip once the driver changes the route during it, or clears it (route
// null): the checked-off stops and the legs to them stay, and the new route
// replaces the rest. It must start where the driver is now. Its drivenMeters,
// from the last checked-off stop (or the start) to there, joins its first
// leg: whoever is aboard does not change between stops. Members with a new
// pickup join the trip; a rider whose pickup is gone before it was done
// leaves it. Returns the data for the trip's update.
export function rerouteTrip(trip, route, memberIds) {
  // Their stops have no ids to tell the done ones by
  if (trip.stops.some((s) => !s.id)) {
    throw new HttpError(
      409,
      "This trip started before its route could change. Finish it first.",
    );
  }
  const done = trip.stops.slice(0, trip.doneStops);
  const checkpoints = route?.checkpoints ?? [];
  if (route && route.legs.length !== checkpoints.length) {
    throw new HttpError(
      409,
      "During a trip the route must start where you are. Share your location first.",
    );
  }
  if (checkpoints.some((c) => done.some((s) => s.id === c.id))) {
    throw new HttpError(409, "The route has a stop that is already done");
  }
  const participantIds = new Map(
    trip.participants.map((p) => [p.userId, p.id]),
  );
  const onTrip = [...participantIds.values()];
  const hasPickup = (stops, id) =>
    stops.some((s) => s.participantId === id && s.kind === "pickup");
  // Aboard from the start: the driver and riders on it without a pickup.
  // Anybody else boards at their pickup, so without one their stops are
  // nobody's: they would otherwise pay for the legs before.
  const fromStart = trip.participants
    .filter((p) => p.isDriver || !hasPickup(trip.stops, p.id))
    .map((p) => p.id);
  const fresh = toStops(checkpoints, memberIds, participantIds);
  const stops = [...done, ...fresh];
  for (const s of fresh) {
    const id = s.participantId;
    if (id && !fromStart.includes(id) && !hasPickup(stops, id)) {
      Object.assign(s, { participantId: null, kind: null });
    }
  }
  checkPickupsFirst(stops);
  const kept = new Set(stops.map((s) => s.participantId));

  const legs = (route?.legs ?? []).map(Math.round);
  if (legs.length > 0) legs[0] += Math.round(route.drivenMeters ?? 0);
  // Without a start the trip has one leg fewer than stops (see splitFare),
  // so a route that changes before its first stop loses its first leg too
  const offset = trip.stops.length - trip.legMeters.length;
  const all = [
    ...trip.legMeters.slice(0, Math.max(0, done.length - offset)),
    ...legs,
  ];
  const legMeters = all.slice(
    Math.max(0, all.length - (stops.length - offset)),
  );
  const totalMeters = sum(legMeters);
  if (totalMeters > MAX_TRIP_METERS) {
    throw new HttpError(409, "The trip is too long");
  }
  return {
    stops,
    legMeters,
    totalMeters,
    participants: {
      create: [...participantIds]
        .filter(([, id]) => kept.has(id) && !onTrip.includes(id))
        .map(([userId, id]) => ({ id, userId })),
      deleteMany: {
        id: {
          in: onTrip.filter((id) => !kept.has(id) && !fromStart.includes(id)),
        },
      },
    },
  };
}
