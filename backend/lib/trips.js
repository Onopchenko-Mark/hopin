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
  revision: true,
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
// left: they are not shown, nor kept once the trip is over or for a member
// once they leave (see forgetStopLocations)
export const withoutLocations = (stops) =>
  stops.map(({ id, participantId, kind, name }) => ({
    id,
    participantId,
    kind,
    name,
  }));

// The trip in progress as viewerId sees it. Changing the route during the
// trip needs only resumeFrom of the locations: the last stop done, or the
// start. Only the driver changes it, so only the driver gets it.
export const formatActiveTrip = (trip, viewerId = null) => {
  if (!trip) return trip;
  const { stops, doneStops, startLocation, participants, ...rest } = trip;
  const isDriver = participants.some(
    (p) => p.isDriver && viewerId && p.user?.id === viewerId,
  );
  return {
    ...rest,
    stops: withoutLocations(stops),
    doneStops,
    ...(isDriver && {
      resumeFrom:
        (doneStops > 0 ? stops[doneStops - 1].location : startLocation) ?? null,
    }),
    participants: participants.map(formatParticipant),
  };
};

// Sends the group a change to its trip in progress, given as its driver
// sees it: only the driver's sockets get resumeFrom
export const emitActiveTrip = (groupId, driverId, event, trip) => {
  const forMembers = { ...trip };
  delete forMembers.resumeFrom;
  io.to(groupId).except(userRoom(driverId)).emit(event, { trip: forMembers });
  io.to(userRoom(driverId)).emit(event, { trip });
};

// The user a checkpoint id "<userId>:pickup" or "<userId>:dropoff" is of
const STOP_ID = /^(.+):(pickup|dropoff)$/;
export const stopOwner = (id) => id.match(STOP_ID)?.[1];

// Takes userId's stops' locations out of groupId's trip in progress inside
// tx, as they leave the group but stay on the trip. False if there is no
// trip in progress.
export async function forgetStopLocations(tx, groupId, userId) {
  const trip = await tx.trip.findFirst({
    where: { groupId, status: "in_progress" },
    select: { id: true, stops: true },
  });
  if (!trip) return false;
  const theirs = (s) => s.id && stopOwner(s.id) === userId;
  if (trip.stops.some(theirs)) {
    await tx.trip.update({
      where: { id: trip.id },
      data: {
        stops: trip.stops.map((s) =>
          theirs(s) ? withoutLocations([s])[0] : s,
        ),
      },
    });
  }
  return true;
}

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

// Participants, including those who have left the group, may open the trip
// and see their share; the rest of the group only hears that it ended
export const announceFinishedTrip = (groupId, userIds, tripId) => {
  const rooms = userIds.map(userRoom);
  // To no rooms at all would be to every socket
  if (rooms.length > 0) {
    io.to(rooms).emit(SocketEvents.TRIP_FINISHED, {
      tripId,
      onTrip: true,
      message: "The trip is over. See what you owe in your trips.",
    });
  }
  io.to(groupId).except(rooms).emit(SocketEvents.TRIP_FINISHED, {
    tripId,
    onTrip: false,
    message: "The trip is over.",
  });
};

export const announceCancelledTrip = ({ groupId, tripId, userIds }, message) =>
  emitToTrip(groupId, userIds, SocketEvents.TRIP_CANCELLED, {
    tripId,
    message,
  });

// The trip's stops for route checkpoints. A checkpoint id is
// "<userId>:pickup" or "<userId>:dropoff"; any other stop, or one of somebody
// not in the group (which keeps no location), is nobody's. participantIds
// maps each user on the trip to their participant id and gains the members
// who are not on it yet. A pickup is labelled with its participant's live
// name, so only other stops keep theirs. Only a stop's coordinates are kept
// of its location.
function toStops(checkpoints, memberIds, participantIds) {
  return checkpoints.map(({ id, name, location: at }) => {
    const [, userId, kind] = id.match(STOP_ID) ?? [];
    const location = at && { latitude: at.latitude, longitude: at.longitude };
    if (!memberIds.includes(userId)) {
      return {
        id,
        participantId: null,
        kind: null,
        name: name.trim(),
        ...(!userId && { location }),
      };
    }
    if (!participantIds.has(userId)) participantIds.set(userId, randomUUID());
    const participantId = participantIds.get(userId);
    const label = kind === "pickup" ? null : name.trim();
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
// Stops done stay with every change of route, so their number is capped too:
// four full routes (groups.js imports this file, so it cannot import its cap)
export const MAX_TRIP_STOPS = 100;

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
// pickup join the trip; a rider aboard from the start stays aboard, so a new
// pickup of theirs is nobody's. A rider who has left the group loses a pickup
// not done, and so the trip; one aboard is dropped off at the last stop done
// (or the start), and pays for no leg after it. A route that leaves out the
// pending pickup of a rider still in the group is refused. Returns the data
// for the trip's update.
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
  // Deleted accounts have no user, so they are only in onTrip
  const participantIds = new Map(
    trip.participants.filter((p) => p.userId).map((p) => [p.userId, p.id]),
  );
  const onTrip = trip.participants.map((p) => p.id);
  const has = (stops, id, kind) =>
    stops.some((s) => s.participantId === id && s.kind === kind);
  const hasPickup = (stops, id) => has(stops, id, "pickup");
  // Aboard from the start: the driver and riders on it without a pickup.
  // Anybody else boards at their pickup, so without one their stops are
  // nobody's: they would otherwise pay for the legs before.
  const fromStart = trip.participants
    .filter((p) => p.isDriver || !hasPickup(trip.stops, p.id))
    .map((p) => p.id);
  const fresh = toStops(checkpoints, memberIds, participantIds);
  const pending = trip.stops.slice(trip.doneStops);
  if (
    route &&
    trip.participants.some(
      (p) =>
        memberIds.includes(p.userId) &&
        hasPickup(pending, p.id) &&
        !hasPickup(fresh, p.id),
    )
  ) {
    throw new HttpError(
      409,
      "The route leaves out a rider still to be picked up. Update the route again, or ask them to share their location.",
    );
  }
  const here =
    (done.length > 0 ? done.at(-1).location : trip.startLocation) ?? null;
  const leftStops = trip.participants
    .filter(
      (p) =>
        !p.isDriver &&
        !memberIds.includes(p.userId) &&
        (hasPickup(done, p.id) || fromStart.includes(p.id)) &&
        !has(done, p.id, "dropoff"),
    )
    .map((p) => ({
      id: randomUUID(),
      participantId: p.id,
      kind: "dropoff",
      name: null,
      location: here,
    }));
  const stops = [...done, ...leftStops, ...fresh];
  if (fresh.length > 0 && stops.length > MAX_TRIP_STOPS) {
    throw new HttpError(
      409,
      "The trip has too many stops. Finish it and start a new one.",
    );
  }
  for (const s of fresh) {
    const id = s.participantId;
    if (!id) continue;
    const nobodys = fromStart.includes(id)
      ? s.kind === "pickup"
      : !hasPickup(stops, id);
    if (nobodys) Object.assign(s, { participantId: null, kind: null });
  }
  checkPickupsFirst(stops);
  const kept = new Set(stops.map((s) => s.participantId));

  // Without a start the trip has one leg fewer than stops (see splitFare),
  // so a route that changes before its first stop loses its first leg too:
  // it counts nothing, also once riders who left are dropped off first
  const offset = trip.stops.length - trip.legMeters.length;
  const legs = (route?.legs ?? []).map(Math.round);
  if (legs.length > 0) {
    legs[0] =
      done.length < offset ? 0 : legs[0] + Math.round(route.drivenMeters ?? 0);
  }
  // Riders who left are dropped off where the trip already is
  legs.unshift(...leftStops.map(() => 0));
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
    doneStops: done.length + leftStops.length,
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
