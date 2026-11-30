import { describe, expect, test } from "vitest";
import { splitFare } from "../lib/fare.js";

const pickup = (participantId) => ({ participantId, kind: "pickup" });
const dropoff = (participantId) => ({ participantId, kind: "dropoff" });

// Dana drives from her start: Ben pickup 4 km, Cal pickup 6 km, Cal drop-off
// 10 km, Ben drop-off 12 km, Dana's destination 8 km. At 10 L/100km and
// $1.50/L a kilometer costs 15 cents, so the legs cost 60, 90, 150, 180 and
// 120 cents: $6.00 in all.
const example = {
  stops: [
    pickup("ben"),
    pickup("cal"),
    dropoff("cal"),
    dropoff("ben"),
    dropoff("dana"),
  ],
  legMeters: [4000, 6000, 10000, 12000, 8000],
  driverId: "dana",
  riderIds: ["ben", "cal"],
  gasPrice: 1.5,
  fuelEfficiency: 10,
};

describe("splitFare", () => {
  test("the worked example: Ben owes 185 cents, Cal 50, Dana absorbs 365", () => {
    const split = splitFare(example);
    // Ben: 90/2 + 150/3 + 180/2; Cal: 150/3
    expect(split.shares).toEqual({ ben: 185, cal: 50 });
    expect(split.driverCents).toBe(365);
    expect(split.computedTotalCents).toBe(600);
    expect(split.totalCents).toBe(600);
    expect(split.legs).toEqual([
      { meters: 4000, costCents: 60, aboard: ["dana"] },
      { meters: 6000, costCents: 90, aboard: ["dana", "ben"] },
      { meters: 10000, costCents: 150, aboard: ["dana", "ben", "cal"] },
      { meters: 12000, costCents: 180, aboard: ["dana", "ben"] },
      { meters: 8000, costCents: 120, aboard: ["dana"] },
    ]);
  });

  test("a removed rider is aboard nowhere and the others pay as if they were not there", () => {
    const split = splitFare({ ...example, riderIds: ["ben"] });
    // Ben: 90/2 + 150/2 + 180/2
    expect(split.shares).toEqual({ ben: 210 });
    expect(split.driverCents).toBe(390);
    expect(split.legs[2].aboard).toEqual(["dana", "ben"]);
  });

  test("a rider without a drop-off rides to the end of the route", () => {
    const split = splitFare({
      ...example,
      stops: [pickup("ben"), pickup("cal"), dropoff("cal"), dropoff("dana")],
      legMeters: [4000, 6000, 10000, 20000],
    });
    // Ben: 90/2 + 150/3 + 300/2; Cal: 150/3
    expect(split.shares).toEqual({ ben: 245, cal: 50 });
    expect(split.legs[3].aboard).toEqual(["dana", "ben"]);
    expect(split.driverCents).toBe(600 - 295);
  });

  test("a rider without a pickup rides from the start", () => {
    const split = splitFare({
      ...example,
      stops: [pickup("cal"), dropoff("cal"), dropoff("ben")],
      legMeters: [10000, 10000, 10000],
    });
    // 150 cents a leg: Ben is aboard all three, Cal the second
    expect(split.shares).toEqual({ ben: 75 + 50 + 75, cal: 50 });
    expect(split.driverCents).toBe(450 - 250);
  });

  test("a route that starts at the first stop has no leg before it", () => {
    // The driver had no location: the route runs Ben pickup -> Ben drop-off
    const split = splitFare({
      ...example,
      stops: [pickup("ben"), dropoff("ben")],
      legMeters: [10000],
      riderIds: ["ben"],
    });
    expect(split.legs).toEqual([
      { meters: 10000, costCents: 150, aboard: ["dana", "ben"] },
    ]);
    expect(split.shares).toEqual({ ben: 75 });
  });

  test("extras are split equally among the driver and the riders who came", () => {
    const split = splitFare({
      ...example,
      riderIds: ["ben"],
      extras: [{ amountCents: 300 }, { amountCents: 100 }],
    });
    // Ben: 210 for gas plus half of 400
    expect(split.shares).toEqual({ ben: 410 });
    expect(split.computedTotalCents).toBe(1000);
    expect(split.driverCents).toBe(590);
  });

  test("an override scales every raw share", () => {
    const split = splitFare({ ...example, overrideTotalCents: 300 });
    expect(split.computedTotalCents).toBe(600);
    expect(split.totalCents).toBe(300);
    // Half of 185 is 92.5, floored
    expect(split.shares).toEqual({ ben: 92, cal: 25 });
    expect(split.driverCents).toBe(300 - 117);
    // Leg costs stay what the fuel cost
    expect(split.legs[0].costCents).toBe(60);
  });

  test("an override of zero makes the trip free", () => {
    const split = splitFare({ ...example, overrideTotalCents: 0 });
    expect(split.shares).toEqual({});
    expect(split.totalCents).toBe(0);
    expect(split.driverCents).toBe(0);
  });

  test("an override with nothing to scale is refused", () => {
    expect(() =>
      splitFare({ ...example, gasPrice: 0, overrideTotalCents: 100 }),
    ).toThrow(expect.objectContaining({ status: 400 }));
    expect(
      splitFare({ ...example, gasPrice: 0, overrideTotalCents: 0 }).totalCents,
    ).toBe(0);
  });

  test("riders' shares are floored and the driver absorbs the leftover cents", () => {
    // 10 cents among three: each rider owes 3.33..., the driver keeps 4
    const split = splitFare({
      stops: [pickup("a"), pickup("b"), dropoff("a"), dropoff("b")],
      legMeters: [0, 0, 0, 0],
      driverId: "d",
      riderIds: ["a", "b"],
      gasPrice: 1.5,
      fuelEfficiency: 10,
      extras: [{ amountCents: 10 }],
    });
    expect(split.shares).toEqual({ a: 3, b: 3 });
    expect(split.driverCents).toBe(4);
    expect(split.totalCents).toBe(10);
  });

  test("fractional fuel costs are summed before flooring", () => {
    // 1.559/L at 7.8 L/100km: 1.21602 cents per 100 m
    const split = splitFare({
      stops: [pickup("a"), dropoff("a")],
      legMeters: [1234, 5678],
      driverId: "d",
      riderIds: ["a"],
      gasPrice: 1.559,
      fuelEfficiency: 7.8,
    });
    const centsPerMeter = (7.8 * 1.559) / 1000;
    expect(split.computedTotalCents).toBe(
      Math.round(6912 * centsPerMeter), // 84.05...
    );
    expect(split.shares).toEqual({ a: Math.floor((5678 * centsPerMeter) / 2) });
    expect(split.driverCents).toBe(84 - split.shares.a);
  });

  test("riders whose share is under a cent get no share", () => {
    const split = splitFare({
      stops: [pickup("a"), dropoff("a"), pickup("b"), dropoff("b")],
      legMeters: [10000, 10, 10000, 10000],
      driverId: "d",
      riderIds: ["a", "b"],
      gasPrice: 1.5,
      fuelEfficiency: 10,
    });
    // a rides 10 m (0.15 cents, half of it theirs); b rides 10 km
    expect(split.shares).toEqual({ b: 75 });
    expect(split.legs[1].aboard).toEqual(["d", "a"]);
    expect(split.driverCents).toBe(450 - 75);
  });

  test("legs with only the driver aboard are the driver's", () => {
    const split = splitFare({
      ...example,
      stops: [pickup("ben"), dropoff("ben"), dropoff("dana")],
      legMeters: [50000, 2000, 50000],
      riderIds: ["ben"],
    });
    // Ben shares only the 2 km between his stops: 30 cents
    expect(split.shares).toEqual({ ben: 15 });
    expect(split.driverCents).toBe(1530 - 15);
    expect(split.legs.map((l) => l.aboard)).toEqual([
      ["dana"],
      ["dana", "ben"],
      ["dana"],
    ]);
  });

  test("a trip with no riders left is all the driver's", () => {
    const split = splitFare({
      ...example,
      riderIds: [],
      extras: [{ amountCents: 500 }],
    });
    expect(split.shares).toEqual({});
    expect(split.driverCents).toBe(1100);
  });
});
