import { describe, expect, test } from "vitest";
import type { Route } from "@/types/route";
import type { ActiveTrip, Participant } from "@/types/trip";
import type { User } from "@/types/user";
import { routeStops } from "./routeStops";
import {
  arrange,
  draftReducer,
  planRoute,
  startDraft,
  stopsKey,
} from "./routeDraft";

const member = (name: string, destination?: string): User => ({
  id: name.toLowerCase(),
  name,
  color: "#123456",
  location: { latitude: 43.7, longitude: -79.3 },
  destination: destination
    ? {
        id: `place-${destination}`,
        name: destination,
        color: "#000000",
        location: { latitude: 43.6, longitude: -79.4 },
      }
    : null,
});
const dan = member("Dan", "Airport");
const ann = member("Ann", "Library");
const bob = member("Bob");
const stops = routeStops([dan, ann, bob], dan.id);
const ids = (list: { id?: string }[]) => list.map((s) => s.id);

// A stored route through the given stop ids, starting at the driver
const routeThrough = (...through: string[]): Route => ({
  geometry: "",
  distance: 1,
  duration: 1,
  legs: through.map(() => 1000),
  checkpoints: through.map((id) => {
    const stop = stops.find((s) => s.id === id)!;
    return {
      id,
      name: stop.user.name,
      color: stop.user.color,
      location:
        stop.kind === "dropoff" ? stop.place.location : stop.user.location!,
    };
  }),
});
const everyStop = routeThrough(
  "bob:pickup",
  "ann:pickup",
  "ann:dropoff",
  "dan:dropoff",
);

describe("the draft", () => {
  test("starts in the stored route's order, with other stops last", () => {
    const draft = startDraft(stops, routeThrough("bob:pickup", "dan:dropoff"));
    expect(draft.order).toEqual([
      "bob:pickup",
      "dan:dropoff",
      "ann:pickup",
      "ann:dropoff",
    ]);
    // Unchanged until the driver or the group changes it
    expect(draft.savedKey).toBe(stopsKey(arrange(stops, draft.order)));
  });

  test("starts in the default order without a route", () => {
    expect(startDraft(stops, null).order).toEqual(ids(stops));
  });

  test("keeps the driver's order and puts a new member's stops last", () => {
    const { order } = startDraft(stops, everyStop);
    const cy = member("Cy", "Museum");
    expect(
      ids(arrange(routeStops([dan, ann, bob, cy], dan.id), order)),
    ).toEqual([...order, "cy:pickup", "cy:dropoff"]);
    // A member who left takes their stops along
    expect(ids(arrange(routeStops([dan, bob], dan.id), order))).toEqual([
      "bob:pickup",
      "dan:dropoff",
    ]);
  });

  test("a move reorders without changing the draft it was given", () => {
    const draft = startDraft(stops, null);
    const frozen = structuredClone(draft);
    const moved = draftReducer(draft, {
      type: "move",
      stops,
      from: "bob:pickup",
      to: "ann:pickup",
    });
    expect(moved.order.slice(0, 2)).toEqual(["bob:pickup", "ann:pickup"]);
    expect(draft).toEqual(frozen);
  });

  test("a move onto itself or a stop gone meanwhile changes nothing", () => {
    const draft = startDraft(stops, null);
    const move = (from: string, to: string) =>
      draftReducer(draft, { type: "move", stops, from, to });
    expect(move("bob:pickup", "bob:pickup")).toBe(draft);
    expect(move("gone:pickup", "bob:pickup")).toBe(draft);
    expect(move("bob:pickup", "gone:pickup")).toBe(draft);
  });

  test("is changed until saved, and not once moved back", () => {
    const draft = startDraft(stops, null);
    const changed = (d: typeof draft) =>
      stopsKey(arrange(stops, d.order)) !== d.savedKey;
    const move = (d: typeof draft, from: string, to: string) =>
      draftReducer(d, {
        type: "move",
        stops: arrange(stops, d.order),
        from,
        to,
      });

    const moved = move(draft, "bob:pickup", "ann:pickup");
    expect(changed(moved)).toBe(true);
    expect(changed(move(moved, "bob:pickup", "ann:pickup"))).toBe(false);

    const key = stopsKey(arrange(stops, moved.order));
    expect(changed(draftReducer(moved, { type: "saved", key }))).toBe(false);
  });

  test("a new drop-off place changes the key, a new position does not", () => {
    const key = stopsKey(stops);
    const moved = { ...ann, location: { latitude: 1, longitude: 1 } };
    expect(stopsKey(routeStops([dan, moved, bob], dan.id))).toBe(key);
    const elsewhere = {
      ...ann,
      destination: { ...dan.destination!, id: "p2" },
    };
    expect(stopsKey(routeStops([dan, elsewhere, bob], dan.id))).not.toBe(key);
  });
});

describe("the plan", () => {
  test("a route through every stop, in any order, is up to date", () => {
    expect(planRoute(stops, null, everyStop, dan).outdated).toBe(false);
  });

  test("a missing route is needed once two places have a location", () => {
    expect(planRoute(stops, null, null, dan).outdated).toBe(true);
    const nowhere = { ...dan, location: null, destination: null };
    const lost = routeStops([nowhere, { ...bob, location: null }], dan.id);
    expect(planRoute(lost, null, null, nowhere).outdated).toBe(false);
  });

  test("a route that misses a stop or moved drop-off is outdated", () => {
    const missing = routeThrough("bob:pickup", "ann:pickup", "dan:dropoff");
    expect(planRoute(stops, null, missing, dan).outdated).toBe(true);
    const away = {
      ...ann.destination!,
      location: { latitude: 1, longitude: 1 },
    };
    const moved = routeStops([dan, { ...ann, destination: away }, bob], dan.id);
    expect(planRoute(moved, null, everyStop, dan).outdated).toBe(true);
  });

  test("a route must start at the driver exactly when they have a location", () => {
    const fromFirstStop = { ...everyStop, legs: [1, 1, 1] };
    const lost = { ...dan, location: null };
    expect(planRoute(stops, null, fromFirstStop, lost).outdated).toBe(false);
    expect(planRoute(stops, null, fromFirstStop, dan).outdated).toBe(true);
    // Saved before legs were kept
    const noLegs = { ...fromFirstStop, legs: undefined };
    expect(planRoute(stops, null, noLegs, lost).outdated).toBe(true);
  });

  describe("during a trip", () => {
    const participant = (id: string, user: User): Participant => ({
      id,
      isDriver: user === dan,
      removed: false,
      userId: user.id,
      name: user.name,
      avatar: null,
      color: user.color,
      share: null,
    });
    // Bob rode from the start, so he has no pickup
    const trip = (doneStops: number): ActiveTrip => ({
      id: "T",
      startedAt: "",
      resumeFrom: null,
      doneStops,
      revision: 0,
      stops: [
        { id: "ann:pickup", participantId: "pa", kind: "pickup", name: null },
        { id: "ann:dropoff", participantId: "pa", kind: "dropoff", name: "L" },
        { id: "dan:dropoff", participantId: "pd", kind: "dropoff", name: "A" },
      ],
      participants: [
        participant("pd", dan),
        participant("pa", ann),
        participant("pb", bob),
      ],
    });
    const route = routeThrough("ann:pickup", "ann:dropoff", "dan:dropoff");

    test("stops done and riders aboard leave the list to reorder", () => {
      const plan = planRoute(stops, trip(1), route, dan);
      expect(ids(plan.done)).toEqual(["ann:pickup"]);
      expect(plan.next?.id).toBe("ann:dropoff");
      expect(ids(plan.remaining)).toEqual(["ann:dropoff", "dan:dropoff"]);
      // Stops done since the route was made do not outdate it
      expect(plan.outdated).toBe(false);
    });

    test("a pending pickup keeps the route's location once the rider's is gone", () => {
      const gone = routeStops([dan, { ...ann, location: null }, bob], dan.id);
      const plan = planRoute(gone, trip(0), route, dan);
      const pickup = plan.toRoute.find((s) => s.id === "ann:pickup")!;
      expect(pickup.kind === "pickup" && pickup.user.location).toEqual(
        ann.location,
      );
      expect(plan.outdated).toBe(false);
      // Not once it is done
      const after = planRoute(gone, trip(1), route, dan);
      expect(ids(after.toRoute)).not.toContain("ann:pickup");
    });
  });
});
