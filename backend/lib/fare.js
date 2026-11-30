import { HttpError } from "../utils/httpError.js";

// Raw shares are fractions of a cent computed in floating point, so a share
// meant to be exactly 185 cents may come out a hair under. Flooring after
// adding this keeps it at 185 and is far below anything that matters.
const EPSILON = 1e-6;

// Splits the fuel cost of a trip and its extras. Pure: no database or I/O.
//
// stops: the route's stops in order, each { participantId, kind } with kind
//   "pickup", "dropoff" or null (a stop that is nobody's)
// legMeters: one per stop when the route starts at the driver's location,
//   one fewer when it starts at the first stop. Leg i ends at stop
//   i + stops.length - legMeters.length.
// driverId: the driver's participant id; riderIds: the riders who came
// gasPrice: CAD per litre; fuelEfficiency: L/100km
// extras: [{ amountCents }], split equally among the driver and riders
// overrideTotalCents: a total to scale every raw share to, or null
//
// A rider is aboard from their pickup (the start without one) to their
// drop-off (the end without one), the driver on every leg. A leg's cost is
// split equally among everyone aboard. Riders' shares are floored to whole
// cents; the driver absorbs the leftover cents and owes nothing.
//
// Returns { legs: [{ meters, costCents, aboard }], computedTotalCents,
// totalCents, shares: { [riderId]: cents } (only shares of a cent or more),
// driverCents }.
export function splitFare({
  stops,
  legMeters,
  driverId,
  riderIds,
  gasPrice,
  fuelEfficiency,
  extras = [],
  overrideTotalCents = null,
}) {
  const offset = stops.length - legMeters.length;
  const stopOf = (id, kind) =>
    stops.findIndex((s) => s.participantId === id && s.kind === kind);
  const rides = riderIds.map((id) => {
    const dropoff = stopOf(id, "dropoff");
    return {
      id,
      pickup: stopOf(id, "pickup"),
      dropoff: dropoff === -1 ? stops.length - 1 : dropoff,
    };
  });

  const raw = new Map([driverId, ...riderIds].map((id) => [id, 0]));
  const add = (id, cents) => raw.set(id, raw.get(id) + cents);
  // L/100km * CAD/L gives CAD per 100 km, which is the cents per kilometer
  const centsPerMeter = (fuelEfficiency * gasPrice) / 1000;
  let rawTotal = 0;

  const legs = legMeters.map((meters, i) => {
    const end = i + offset;
    const aboard = [
      driverId,
      ...rides
        .filter(({ pickup, dropoff }) => pickup < end && end <= dropoff)
        .map(({ id }) => id),
    ];
    const cost = meters * centsPerMeter;
    for (const id of aboard) add(id, cost / aboard.length);
    rawTotal += cost;
    return { meters, costCents: Math.round(cost), aboard };
  });

  const extrasCents = extras.reduce((sum, e) => sum + e.amountCents, 0);
  for (const id of raw.keys()) add(id, extrasCents / raw.size);
  rawTotal += extrasCents;

  let scale = 1;
  if (overrideTotalCents != null && overrideTotalCents !== rawTotal) {
    if (rawTotal === 0) {
      throw new HttpError(
        400,
        "There is no cost to scale to overrideTotalCents: add a gas price and fuel efficiency, or an extra",
      );
    }
    scale = overrideTotalCents / rawTotal;
  }

  const shares = {};
  for (const id of riderIds) {
    const cents = Math.floor(raw.get(id) * scale + EPSILON);
    if (cents > 0) shares[id] = cents;
  }
  const computedTotalCents = Math.round(rawTotal);
  const totalCents = overrideTotalCents ?? computedTotalCents;
  const riderCents = Object.values(shares).reduce((a, b) => a + b, 0);
  return {
    legs,
    computedTotalCents,
    totalCents,
    shares,
    driverCents: totalCents - riderCents,
  };
}
