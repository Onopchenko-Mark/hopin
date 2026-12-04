import { randomUUID } from "node:crypto";
import { io, userRoom } from "./socket.js";
import { SocketEvents } from "./socket-events.js";
import { HttpError } from "../utils/httpError.js";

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

// The trip's stops for route checkpoints, whose ids are "<userId>:pickup" or
// "<userId>:dropoff" for a member's stop. Any other stop is nobody's, and one
// of somebody not in the group keeps no location, because leaving took it
// out. participantIds (user id to participant id) gains the members not on
// the trip yet. A pickup's label is its participant's live name, so only
// other stops keep a name.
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

// Changing the route during a trip. The steps below touch no database or
// socket, so each can be tested alone; rerouteTrip puts them together. A participant "on from the
// start" is the driver or a rider with no pickup on the trip.

const has = (stops, participantId, kind) =>
  stops.some((s) => s.participantId === participantId && s.kind === kind);
const doneStopsOf = (trip) => trip.stops.slice(0, trip.doneStops);

// Refuses a reroute that cannot apply: stops without ids (trips started
// before routes could change) cannot be told apart, a new route must start
// where the driver is (one leg per checkpoint), and a done stop is not
// visited again
export function checkReroute(trip, route) {
  if (trip.stops.some((s) => !s.id)) {
    throw new HttpError(
      409,
      "This trip started before its route could change. Finish it first.",
    );
  }
  if (route && route.legs.length !== route.checkpoints.length) {
    throw new HttpError(
      409,
      "During a trip the route must start where you are. Share your location first.",
    );
  }
  const done = doneStopsOf(trip);
  if (route?.checkpoints.some((c) => done.some((s) => s.id === c.id))) {
    throw new HttpError(409, "The route has a stop that is already done");
  }
}

// The ids of the participants on the trip from the start
export const onFromStart = (trip) =>
  trip.participants
    .filter((p) => p.isDriver || !has(trip.stops, p.id, "pickup"))
    .map((p) => p.id);

// Refuses a new route that leaves out the pending pickup of a rider still in
// the group, because they would silently lose their seat
export function checkPickupsKept(trip, fresh, memberIds) {
  const pending = trip.stops.slice(trip.doneStops);
  const dropped = trip.participants.some(
    (p) =>
      memberIds.includes(p.userId) &&
      has(pending, p.id, "pickup") &&
      !has(fresh, p.id, "pickup"),
  );
  if (dropped) {
    throw new HttpError(
      409,
      "The route leaves out a rider still to be picked up. Update the route again, or ask them to share their location.",
    );
  }
}

// Drop-offs for the riders who left the group while aboard (picked up, or on
// from the start, and not dropped off yet), where the trip is now: the last
// stop done, or the start. They pay for no leg after it. A rider who left
// before their pickup simply loses it, and so the trip.
export function dropOffLeavers(trip, memberIds, fromStart) {
  const done = doneStopsOf(trip);
  const here =
    (done.length > 0 ? done.at(-1).location : trip.startLocation) ?? null;
  return trip.participants
    .filter(
      (p) =>
        !p.isDriver &&
        !memberIds.includes(p.userId) &&
        (has(done, p.id, "pickup") || fromStart.includes(p.id)) &&
        !has(done, p.id, "dropoff"),
    )
    .map((p) => ({
      id: randomUUID(),
      participantId: p.id,
      kind: "dropoff",
      name: null,
      location: here,
    }));
}

// The new route's stops, with those that cannot be a participant's made
// nobody's. Whoever is on from the start stays aboard, so a new pickup of
// theirs is nobody's. Anybody else boards at a pickup, so without one among
// stops (the trip's after the reroute) their stops are nobody's, because
// they would otherwise pay for the legs before.
export function disownStops(fresh, stops, fromStart) {
  return fresh.map((s) => {
    const id = s.participantId;
    if (!id) return s;
    const nobodys = fromStart.includes(id)
      ? s.kind === "pickup"
      : !has(stops, id, "pickup");
    return nobodys ? { ...s, participantId: null, kind: null } : s;
  });
}

// The trip's legs after the reroute: the legs to the stops done stay, a
// leaver's drop-off adds a leg of 0 m (it is where the trip already is), and
// the route's legs follow. drivenMeters joins the route's first leg, because
// whoever is aboard does not change between stops. A trip without a start
// has one leg fewer than stops (see splitFare), so a reroute before its first
// stop gives the route's first leg 0 m. stopCount is the new number of stops.
export function rerouteLegs(trip, route, leaverCount, stopCount) {
  const done = doneStopsOf(trip).length;
  const offset = trip.stops.length - trip.legMeters.length;
  const legs = (route?.legs ?? []).map(Math.round);
  if (legs.length > 0) {
    legs[0] = done < offset ? 0 : legs[0] + Math.round(route.drivenMeters ?? 0);
  }
  const all = [
    ...trip.legMeters.slice(0, Math.max(0, done - offset)),
    ...Array(leaverCount).fill(0),
    ...legs,
  ];
  return all.slice(Math.max(0, all.length - (stopCount - offset)));
}

// Who joins and who leaves the trip: members with a stop that is theirs
// join; participants left with none leave it, except those on from the
// start, who rode the legs before and pay for them. participantIds maps
// each user to their participant id, new ones included.
export function participantChanges(trip, participantIds, stops, fromStart) {
  const kept = new Set(stops.map((s) => s.participantId));
  const onTrip = trip.participants.map((p) => p.id);
  return {
    create: [...participantIds]
      .filter(([, id]) => kept.has(id) && !onTrip.includes(id))
      .map(([userId, id]) => ({ id, userId })),
    deleteMany: {
      id: {
        in: onTrip.filter((id) => !kept.has(id) && !fromStart.includes(id)),
      },
    },
  };
}

// The data for the trip's update once the driver changes the route during
// it, or clears it (route null): the stops done stay and the new route
// replaces the rest.
export function rerouteTrip(trip, route, memberIds) {
  checkReroute(trip, route);
  // Deleted accounts have no user, so they are not in this map
  const participantIds = new Map(
    trip.participants.filter((p) => p.userId).map((p) => [p.userId, p.id]),
  );
  const fromStart = onFromStart(trip);
  const fresh = toStops(route?.checkpoints ?? [], memberIds, participantIds);
  if (route) checkPickupsKept(trip, fresh, memberIds);

  const done = doneStopsOf(trip);
  const leavers = dropOffLeavers(trip, memberIds, fromStart);
  const before = [...done, ...leavers];
  if (fresh.length > 0 && before.length + fresh.length > MAX_TRIP_STOPS) {
    throw new HttpError(
      409,
      "The trip has too many stops. Finish it and start a new one.",
    );
  }
  const stops = [
    ...before,
    ...disownStops(fresh, [...before, ...fresh], fromStart),
  ];
  checkPickupsFirst(stops);

  const legMeters = rerouteLegs(trip, route, leavers.length, stops.length);
  const totalMeters = sum(legMeters);
  if (totalMeters > MAX_TRIP_METERS) {
    throw new HttpError(409, "The trip is too long");
  }
  return {
    stops,
    doneStops: before.length,
    legMeters,
    totalMeters,
    participants: participantChanges(trip, participantIds, stops, fromStart),
  };
}
