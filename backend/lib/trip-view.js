import { withoutLocations } from "./trips.js";

// What clients get of trips. Names come from the live account, so a deleted
// one shows as this.
const DELETED_USER = "Deleted user";

export const toNumber = (decimal) => (decimal == null ? null : Number(decimal));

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

// "Pick up Ben", "Drop off Ben at Union Station", or a stop's own name
export function stopLabel(stop, names) {
  const name = names.get(stop.participantId);
  if (stop.kind === "pickup") return `Pick up ${name}`;
  if (stop.kind === "dropoff") {
    return stop.name ? `Drop off ${name} at ${stop.name}` : `Drop off ${name}`;
  }
  return stop.name || "Stop";
}

// Each leg with the labels of the stops it runs between. A trip without a
// start has one leg fewer than stops, so its first leg starts at a stop.
export function labelLegs(trip, participants, legs) {
  const names = new Map(participants.map((p) => [p.id, p.name]));
  const labels = trip.stops.map((stop) => stopLabel(stop, names));
  const offset = trip.stops.length - trip.legMeters.length;
  return legs.map((leg, i) => ({
    from: labels[i + offset - 1] ?? "Start",
    to: labels[i + offset],
    ...leg,
  }));
}

// The participants in trip order, because the database returns them in none:
// the driver first, then riders by their first stop, and last any with none
// (aboard from the start, their stops dropped by a reroute)
export function participantsInOrder(trip) {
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
export function formatTrip(trip) {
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

// A trip in the list of userId's trips
export function formatTripSummary(trip, userId) {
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
}

// The split a finish would record, before it is saved
export function formatPreview(trip, split, extras) {
  const participants = trip.participants.map(formatParticipant);
  return {
    legs: labelLegs(trip, participants, split.legs),
    extras,
    computedTotalCents: split.computedTotalCents,
    totalCents: split.totalCents,
    shares: Object.entries(split.shares).map(([id, amountCents]) => ({
      participantId: id,
      amountCents,
    })),
    driverCents: split.driverCents,
  };
}
