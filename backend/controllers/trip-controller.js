import { Prisma } from "@prisma/client";
import { io, userRoom } from "../lib/socket.js";
import { SocketEvents } from "../lib/socket-events.js";
import { prisma } from "../lib/prisma.js";
import { assertMember, lockAsDriver } from "../lib/groups.js";
import { splitFare } from "../lib/fare.js";
import {
  activeTripSelect,
  announceCancelledTrip,
  announceFinishedTrip,
  cancelActiveTrip,
  emitActiveTrip,
  formatActiveTrip,
  formatParticipant,
  participantSelect,
  snapshotRoute,
  withoutLocations,
} from "../lib/trips.js";
import { HttpError, sendError } from "../utils/httpError.js";

// Trips are started, cancelled and finished by the group's driver under the
// group's row lock, like every other change to the group, so two of them
// never interleave. Shares outlive the group and are changed by their rider
// and the trip's driver only.

const tripInclude = { participants: { select: participantSelect } };

const toNumber = (decimal) => (decimal == null ? null : Number(decimal));

export const startTrip = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;
  try {
    const trip = await prisma.$transaction(async (tx) => {
      await lockAsDriver(
        tx,
        groupId,
        userId,
        "Only the driver can start a trip",
      );
      const { route, members, trips } = await tx.group.findUnique({
        where: { id: groupId },
        select: {
          route: true,
          members: { select: { id: true, location: true } },
          trips: { where: { status: "in_progress" }, select: { id: true } },
        },
      });
      if (trips.length > 0) {
        throw new HttpError(409, "A trip is already in progress");
      }
      if (!route)
        throw new HttpError(409, "Set a route before starting a trip");
      if (!Array.isArray(route.legs)) {
        throw new HttpError(
          409,
          "This route has no leg distances. Regenerate it to start a trip.",
        );
      }
      const memberIds = members.map((m) => m.id);
      const driver = members.find((m) => m.id === userId);
      return tx.trip.create({
        data: {
          groupId,
          driverId: userId,
          ...snapshotRoute(route, userId, memberIds, driver.location),
        },
        select: activeTripSelect,
      });
    });
    const activeTrip = formatActiveTrip(trip, userId);
    emitActiveTrip(groupId, userId, SocketEvents.TRIP_STARTED, activeTrip);
    res.status(201).json(activeTrip);
  } catch (err) {
    sendError(res, err, "Error starting trip");
  }
};

// The driver checks the stops off in route order and may undo the last:
// doneStops is the new count, one more or one fewer than from, the count
// they saw, and stopId the id of the stop checked off or undone (null for a
// trip started before stops had ids). It applies only to the trip they saw;
// once applied, the same request again changes nothing, so a repeated tap is
// harmless.
export const updateTripProgress = async (req, res) => {
  const { id: groupId } = req.params;
  const { from, doneStops, stopId } = req.body;
  try {
    const trip = await prisma.$transaction(async (tx) => {
      await lockAsDriver(
        tx,
        groupId,
        req.user.id,
        "Only the driver can check off stops",
      );
      const trip = await tx.trip.findFirst({
        where: { groupId, status: "in_progress" },
        select: activeTripSelect,
      });
      if (!trip) throw new HttpError(409, "No trip is in progress");
      // Where the stop is once the change applies: the last done for a
      // check-off, the first not done for an undo
      const stop = trip.stops[doneStops > from ? doneStops - 1 : doneStops];
      const same = !!stop && (stop.id ?? null) === stopId;
      if (same && trip.doneStops === doneStops) return trip;
      if (!same || trip.doneStops !== from) {
        throw new HttpError(
          409,
          "The trip changed meanwhile. Check the stops and try again.",
        );
      }
      return tx.trip.update({
        where: { id: trip.id },
        data: { doneStops, revision: { increment: 1 } },
        select: activeTripSelect,
      });
    });
    const activeTrip = formatActiveTrip(trip, req.user.id);
    emitActiveTrip(groupId, req.user.id, SocketEvents.TRIP_UPDATED, activeTrip);
    res.status(200).json(activeTrip);
  } catch (err) {
    sendError(res, err, "Error updating trip progress");
  }
};

export const cancelTrip = async (req, res) => {
  const { id: groupId } = req.params;
  try {
    const cancelled = await prisma.$transaction(async (tx) => {
      await lockAsDriver(
        tx,
        groupId,
        req.user.id,
        "Only the driver can cancel the trip",
      );
      const trip = await cancelActiveTrip(tx, groupId);
      if (!trip) throw new HttpError(409, "No trip is in progress");
      return trip;
    });
    announceCancelledTrip(cancelled, "The driver cancelled the trip");
    res.status(200).json({ message: "Trip cancelled" });
  } catch (err) {
    sendError(res, err, "Error cancelling trip");
  }
};

// The group's trip in progress, if userId drives it
async function tripToFinish(tx, groupId, userId) {
  const trip = await tx.trip.findFirst({
    where: { groupId, status: "in_progress" },
    include: tripInclude,
  });
  if (!trip) throw new HttpError(409, "No trip is in progress");
  if (trip.driverId !== userId) {
    throw new HttpError(403, "Only the driver can finish the trip");
  }
  return trip;
}

// The split for a finish body: { gasPrice, fuelEfficiency, extras,
// removeParticipantIds, overrideTotalCents }, checked by the router
function splitTrip(trip, body) {
  const riders = trip.participants.filter((p) => !p.isDriver);
  const removed = new Set(body.removeParticipantIds);
  if ([...removed].some((id) => !riders.some((p) => p.id === id))) {
    throw new HttpError(
      400,
      "removeParticipantIds may only name riders on this trip",
    );
  }
  return splitFare({
    stops: trip.stops,
    legMeters: trip.legMeters,
    driverId: trip.participants.find((p) => p.isDriver).id,
    riderIds: riders.filter((p) => !removed.has(p.id)).map((p) => p.id),
    gasPrice: body.gasPrice,
    fuelEfficiency: body.fuelEfficiency,
    extras: body.extras,
    overrideTotalCents: body.overrideTotalCents,
  });
}

// "Pick up Ben", "Drop off Ben at Union Station", or a stop's own name
function stopLabel(stop, names) {
  const name = names.get(stop.participantId);
  if (stop.kind === "pickup") return `Pick up ${name}`;
  if (stop.kind === "dropoff") {
    return stop.name ? `Drop off ${name} at ${stop.name}` : `Drop off ${name}`;
  }
  return stop.name || "Stop";
}

// Each leg with the labels of the stops it runs between
function labelLegs(trip, participants, legs) {
  const names = new Map(participants.map((p) => [p.id, p.name]));
  const labels = trip.stops.map((stop) => stopLabel(stop, names));
  const offset = trip.stops.length - trip.legMeters.length;
  return legs.map((leg, i) => ({
    from: labels[i + offset - 1] ?? "Start",
    to: labels[i + offset],
    ...leg,
  }));
}

// A trip's participants in trip order: the driver first, then riders by
// their first stop, and last any left with none (aboard from the start,
// their stops dropped by a reroute). The database returns them in no
// particular order.
function participantsInOrder(trip) {
  const order = (p) => {
    if (p.isDriver) return -1;
    const i = trip.stops.findIndex((s) => s.participantId === p.id);
    return i === -1 ? trip.stops.length : i;
  };
  return trip.participants
    .map(formatParticipant)
    .sort((a, b) => order(a) - order(b));
}

// The full breakdown of a trip, for its driver and participants
function formatTrip(trip) {
  const participants = participantsInOrder(trip);
  const legs = trip.legs ?? trip.legMeters.map((meters) => ({ meters }));
  const riderCents = participants.reduce(
    (sum, p) => sum + (p.share?.amountCents ?? 0),
    0,
  );
  return {
    id: trip.id,
    groupId: trip.groupId,
    status: trip.status,
    startedAt: trip.startedAt,
    finishedAt: trip.finishedAt,
    participants,
    totalMeters: trip.totalMeters,
    gasPrice: toNumber(trip.gasPrice),
    fuelEfficiency: toNumber(trip.fuelEfficiency),
    extras: trip.extras,
    legs: labelLegs(trip, participants, legs),
    computedTotalCents: trip.computedTotalCents,
    totalCents: trip.totalCents,
    driverCents: trip.totalCents == null ? null : trip.totalCents - riderCents,
  };
}

// The split the same body would give, without saving anything
export const previewTrip = async (req, res) => {
  try {
    await assertMember(prisma, req.params.id, req.user.id);
    const trip = await tripToFinish(prisma, req.params.id, req.user.id);
    const split = splitTrip(trip, req.body);
    const participants = trip.participants.map(formatParticipant);
    res.status(200).json({
      legs: labelLegs(trip, participants, split.legs),
      extras: req.body.extras,
      computedTotalCents: split.computedTotalCents,
      totalCents: split.totalCents,
      shares: Object.entries(split.shares).map(([id, amountCents]) => ({
        participantId: id,
        amountCents,
      })),
      driverCents: split.driverCents,
    });
  } catch (err) {
    sendError(res, err, "Error previewing trip");
  }
};

// Records the split. The fuel efficiency becomes the driver's default; the
// gas price is the default for their next trip by being this one's.
export const finishTrip = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;
  const { gasPrice, fuelEfficiency, extras } = req.body;
  try {
    const tripId = await prisma.$transaction(async (tx) => {
      await lockAsDriver(
        tx,
        groupId,
        userId,
        "Only the driver can finish the trip",
      );
      const trip = await tripToFinish(tx, groupId, userId);
      const split = splitTrip(trip, req.body);
      await tx.trip.update({
        where: { id: trip.id },
        data: {
          status: "finished",
          finishedAt: new Date(),
          gasPrice,
          fuelEfficiency,
          extras,
          legs: split.legs,
          computedTotalCents: split.computedTotalCents,
          totalCents: split.totalCents,
          stops: withoutLocations(trip.stops),
          startLocation: Prisma.DbNull,
        },
      });
      await tx.tripParticipant.updateMany({
        where: { id: { in: req.body.removeParticipantIds } },
        data: { removed: true },
      });
      for (const [id, shareCents] of Object.entries(split.shares)) {
        await tx.tripParticipant.update({
          where: { id },
          data: { shareCents, shareStatus: "unpaid" },
        });
      }
      await tx.user.update({ where: { id: userId }, data: { fuelEfficiency } });
      return trip.id;
    });
    const trip = formatTrip(
      await prisma.trip.findUnique({
        where: { id: tripId },
        include: tripInclude,
      }),
    );
    announceFinishedTrip(
      groupId,
      trip.participants.map((p) => p.userId).filter(Boolean),
      tripId,
    );
    res.status(200).json(trip);
  } catch (err) {
    sendError(res, err, "Error finishing trip");
  }
};

// The prefill for the finish form: the driver's fuel efficiency and the gas
// price of the last trip they finished, each null if there is none yet
export const getTripDefaults = async (req, res) => {
  const userId = req.user.id;
  try {
    const [user, lastTrip] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { fuelEfficiency: true },
      }),
      prisma.trip.findFirst({
        where: { driverId: userId, status: "finished" },
        orderBy: { finishedAt: "desc" },
        select: { gasPrice: true },
      }),
    ]);
    res.status(200).json({
      gasPrice: toNumber(lastTrip?.gasPrice),
      fuelEfficiency: toNumber(user?.fuelEfficiency),
    });
  } catch (err) {
    sendError(res, err, "Error fetching trip defaults");
  }
};

export const TRIPS_PAGE_SIZE = 20;

// Finished trips the caller drove or has a share in, newest first, a page at
// a time: pass the last trip's id as cursor for the next page
export const listTrips = async (req, res) => {
  const userId = req.user.id;
  const { cursor } = req.query;
  try {
    const trips = await prisma.trip.findMany({
      where: {
        status: "finished",
        OR: [
          { driverId: userId },
          { participants: { some: { userId, shareCents: { not: null } } } },
        ],
      },
      orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
      take: TRIPS_PAGE_SIZE + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      include: tripInclude,
    });
    const page = trips.slice(0, TRIPS_PAGE_SIZE).map((trip) => {
      const participants = participantsInOrder(trip);
      const driver = participants.find((p) => p.isDriver);
      const mine = participants.find((p) => p.userId === userId);
      return {
        id: trip.id,
        groupId: trip.groupId,
        startedAt: trip.startedAt,
        finishedAt: trip.finishedAt,
        totalMeters: trip.totalMeters,
        totalCents: trip.totalCents,
        isDriver: trip.driverId === userId,
        driver: { userId: driver.userId, name: driver.name },
        myShare: mine?.share && { participantId: mine.id, ...mine.share },
        shares: participants
          .filter((p) => p.share)
          .map((p) => ({
            participantId: p.id,
            userId: p.userId,
            name: p.name,
            ...p.share,
          })),
      };
    });
    res.status(200).json({
      trips: page,
      nextCursor: trips.length > TRIPS_PAGE_SIZE ? page.at(-1).id : null,
    });
  } catch (err) {
    sendError(res, err, "Error listing trips");
  }
};

// Only its driver and participants may read a trip
export const getTrip = async (req, res) => {
  try {
    const trip = await prisma.trip.findUnique({
      where: { id: req.params.id },
      include: tripInclude,
    });
    if (!trip) throw new HttpError(404, "Trip not found");
    if (!trip.participants.some((p) => p.user?.id === req.user.id)) {
      throw new HttpError(403, "You were not on this trip");
    }
    res.status(200).json(formatTrip(trip));
  } catch (err) {
    sendError(res, err, "Error fetching trip");
  }
};

// Who may move a share from one status to another. The driver settles it:
// confirms it at any time, for example when paid in cash, declines a rider's
// mark and may undo a confirmation. The rider's mark is an optional heads-up
// to the driver, which they may undo until the share is confirmed.
const TRANSITIONS = {
  unpaid: { marked_paid: ["rider"], confirmed: ["driver"] },
  marked_paid: { unpaid: ["rider", "driver"], confirmed: ["driver"] },
  confirmed: { unpaid: ["driver"] },
};

export const updateShare = async (req, res) => {
  const { id: tripId, participantId } = req.params;
  const { status } = req.body;
  const userId = req.user.id;
  try {
    const share = await prisma.tripParticipant.findFirst({
      where: { id: participantId, tripId, shareStatus: { not: null } },
      select: {
        userId: true,
        shareStatus: true,
        trip: { select: { driverId: true, finishedAt: true } },
      },
    });
    const roles = [
      share?.userId === userId && "rider",
      share?.trip.driverId === userId && "driver",
    ];
    if (!share || !roles.some(Boolean)) {
      throw new HttpError(404, "Share not found");
    }
    const allowed = TRANSITIONS[share.shareStatus][status];
    if (!allowed) {
      throw new HttpError(
        409,
        `A share that is ${share.shareStatus} cannot become ${status}`,
      );
    }
    if (!allowed.some((role) => roles.includes(role))) {
      throw new HttpError(
        403,
        allowed.includes("driver")
          ? "Only the driver can do that"
          : "Only the rider can do that",
      );
    }
    // Only from the status just read, so a concurrent change is not undone
    const { count } = await prisma.tripParticipant.updateMany({
      where: { id: participantId, shareStatus: share.shareStatus },
      data: { shareStatus: status },
    });
    if (count === 0) {
      throw new HttpError(409, "The share changed meanwhile. Reload it.");
    }
    const updated = await prisma.tripParticipant.findUnique({
      where: { id: participantId },
      select: participantSelect,
    });
    // finishedAt names the trip in a notice
    const payload = {
      tripId,
      finishedAt: share.trip.finishedAt,
      share: formatParticipant(updated),
    };
    io.to(
      [share.userId, share.trip.driverId].filter(Boolean).map(userRoom),
    ).emit(SocketEvents.SHARE_UPDATED, payload);
    res.status(200).json(payload.share);
  } catch (err) {
    sendError(res, err, "Error updating share");
  }
};
