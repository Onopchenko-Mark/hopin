import { describe, expect, test } from "vitest";
import {
  checkPickupsKept,
  checkReroute,
  disownStops,
  dropOffLeavers,
  onFromStart,
  participantChanges,
  rerouteLegs,
} from "../lib/trips.js";

// The steps rerouteTrip is made of, each on its own. Participants: the
// driver pd (user d), rider pa (user a) who boards at a pickup, and rider pc
// (user c) who is on from the start (a drop-off but no pickup).
const stop = (id, participantId = null, kind = null, location) => ({
  id,
  participantId,
  kind,
  name: null,
  ...(location && { location }),
});
const here = { latitude: 43.6, longitude: -79.4 };
const trip = (overrides) => ({
  stops: [
    stop("a:pickup", "pa", "pickup", here),
    stop("c:dropoff", "pc", "dropoff"),
    stop("a:dropoff", "pa", "dropoff"),
    stop("d:dropoff", "pd", "dropoff"),
  ],
  legMeters: [100, 200, 300, 400],
  doneStops: 1,
  startLocation: { latitude: 1, longitude: 2 },
  participants: [
    { id: "pd", userId: "d", isDriver: true },
    { id: "pa", userId: "a", isDriver: false },
    { id: "pc", userId: "c", isDriver: false },
  ],
  ...overrides,
});
const route = (ids, legs = ids.map(() => 1000)) => ({
  checkpoints: ids.map((id) => ({ id, name: id })),
  legs,
});

describe("checkReroute", () => {
  test("accepts a route from where the driver is, and no route", () => {
    expect(() => checkReroute(trip(), route(["d:dropoff"]))).not.toThrow();
    expect(() => checkReroute(trip(), null)).not.toThrow();
  });

  test("refuses stops without ids", () => {
    const old = trip({ stops: [{ participantId: null, kind: null }] });
    expect(() => checkReroute(old, null)).toThrow(/Finish it first/);
  });

  test("refuses a route that starts at its first stop", () => {
    expect(() => checkReroute(trip(), route(["x", "y"], [1]))).toThrow(
      /start where you are/,
    );
  });

  test("refuses a stop that is already done", () => {
    expect(() => checkReroute(trip(), route(["a:pickup"]))).toThrow(
      /already done/,
    );
  });
});

describe("onFromStart", () => {
  test("is the driver and the riders without a pickup", () => {
    expect(onFromStart(trip())).toEqual(["pd", "pc"]);
  });
});

describe("checkPickupsKept", () => {
  const pending = trip({ doneStops: 0 });
  const fresh = [stop("a:pickup", "pa", "pickup")];

  test("passes when a member's pending pickup is still there", () => {
    expect(() => checkPickupsKept(pending, fresh, ["d", "a"])).not.toThrow();
  });

  test("refuses a route without a member's pending pickup", () => {
    expect(() => checkPickupsKept(pending, [], ["d", "a"])).toThrow(
      /leaves out a rider/,
    );
  });

  test("ignores riders who left the group or were picked up already", () => {
    expect(() => checkPickupsKept(pending, [], ["d"])).not.toThrow();
    expect(() => checkPickupsKept(trip(), [], ["d", "a"])).not.toThrow();
  });
});

describe("dropOffLeavers", () => {
  test("drops off riders who left while aboard, at the last stop done", () => {
    const stops = dropOffLeavers(trip(), ["d"], ["pd", "pc"]);
    expect(stops).toEqual(
      ["pa", "pc"].map((participantId) => ({
        id: expect.any(String),
        participantId,
        kind: "dropoff",
        name: null,
        location: here,
      })),
    );
  });

  test("before any stop is done, at the start", () => {
    const [left] = dropOffLeavers(trip({ doneStops: 0 }), ["d", "a"], ["pc"]);
    expect(left).toMatchObject({
      participantId: "pc",
      location: trip().startLocation,
    });
  });

  test("leaves out members, riders not picked up yet, and those dropped off", () => {
    expect(dropOffLeavers(trip(), ["d", "a", "c"], ["pd", "pc"])).toEqual([]);
    expect(dropOffLeavers(trip({ doneStops: 0 }), ["d", "c"], [])).toEqual([]);
    expect(dropOffLeavers(trip({ doneStops: 3 }), ["d"], [])).toEqual([]);
  });
});

describe("disownStops", () => {
  test("a new pickup of a rider on from the start is nobody's", () => {
    const fresh = [
      stop("c:pickup", "pc", "pickup"),
      stop("c:dropoff", "pc", "dropoff"),
    ];
    expect(disownStops(fresh, fresh, ["pd", "pc"])).toEqual([
      stop("c:pickup"),
      stop("c:dropoff", "pc", "dropoff"),
    ]);
  });

  test("a rider who boards at a pickup keeps stops only with one", () => {
    const drop = stop("a:dropoff", "pa", "dropoff");
    expect(disownStops([drop], [drop], [])).toEqual([stop("a:dropoff")]);
    const withPickup = [stop("a:pickup", "pa", "pickup"), drop];
    expect(disownStops([drop], withPickup, [])).toEqual([drop]);
  });

  test("leaves stops that are nobody's alone", () => {
    expect(disownStops([stop("x")], [], [])).toEqual([stop("x")]);
  });
});

describe("rerouteLegs", () => {
  test("keeps the legs to the stops done and adds drivenMeters to the next", () => {
    const next = { ...route(["c:dropoff", "d:dropoff"]), drivenMeters: 49.6 };
    expect(rerouteLegs(trip(), next, 0, 3)).toEqual([100, 1050, 1000]);
  });

  test("puts a 0 m leg before the route for each leaver", () => {
    expect(rerouteLegs(trip(), route(["d:dropoff"]), 2, 4)).toEqual([
      100, 0, 0, 1000,
    ]);
  });

  test("without a start, a reroute before the first stop drops the route's first leg", () => {
    const noStart = trip({ legMeters: [200, 300, 400], doneStops: 0 });
    expect(rerouteLegs(noStart, route(["x", "y"]), 0, 2)).toEqual([1000]);
  });

  test("clearing the route keeps only the legs done", () => {
    expect(rerouteLegs(trip({ doneStops: 2 }), null, 0, 2)).toEqual([100, 200]);
  });
});

describe("participantChanges", () => {
  const ids = new Map([
    ["d", "pd"],
    ["a", "pa"],
    ["c", "pc"],
    ["e", "pe"],
  ]);

  test("adds members with a stop and removes riders left without one", () => {
    const stops = [
      stop("e:pickup", "pe", "pickup"),
      stop("d:dropoff", "pd", "dropoff"),
    ];
    expect(participantChanges(trip(), ids, stops, ["pd", "pc"])).toEqual({
      create: [{ id: "pe", userId: "e" }],
      deleteMany: { id: { in: ["pa"] } },
    });
  });

  test("keeps those on from the start, who rode the legs before", () => {
    const { deleteMany } = participantChanges(trip(), ids, [], ["pd", "pc"]);
    expect(deleteMany.id.in).toEqual(["pa"]);
  });
});
