import { describe, expect, test } from "vitest";
import type { User } from "@/types/user";
import {
  routeStops,
  stopAnnouncements,
  stopLocation,
  stopName,
} from "./routeStops";

const place = (id: string) => ({
  id,
  name: `Place ${id}`,
  color: "#000000",
  location: { latitude: 43.6, longitude: -79.4 },
});
const member = (id: string, destination?: string): User => ({
  id,
  name: id,
  color: `#${id}${id}${id}`,
  location: { latitude: 43.7, longitude: -79.3 },
  destination: destination ? place(destination) : null,
});

const ids = (members: User[], driverId?: string) =>
  routeStops(members, driverId).map((s) => s.id);

describe("routeStops", () => {
  test("picks up every other member, then drops them off, the driver last", () => {
    const members = [member("a", "pa"), member("b", "pb"), member("c", "pc")];
    expect(ids(members, "b")).toEqual([
      "a:pickup",
      "c:pickup",
      "a:dropoff",
      "c:dropoff",
      "b:dropoff",
    ]);
  });

  test("members without a destination are picked up but not dropped off", () => {
    const members = [member("a"), member("b", "pb"), member("c")];
    expect(ids(members, "a")).toEqual(["b:pickup", "c:pickup", "b:dropoff"]);
  });

  test("a driver without a destination has no stop of their own", () => {
    expect(ids([member("a"), member("b", "pb")], "a")).toEqual([
      "b:pickup",
      "b:dropoff",
    ]);
    expect(ids([member("a")], "a")).toEqual([]);
  });

  test("with no driver every member is a passenger", () => {
    expect(ids([member("a", "pa"), member("b")])).toEqual([
      "a:pickup",
      "b:pickup",
      "a:dropoff",
    ]);
  });

  test("ids stay unique when two members share a destination", () => {
    const stops = routeStops([member("a", "p"), member("b", "p")], "a");
    const all = stops.map((s) => s.id);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("stopLocation", () => {
  test("a pickup is where the member is", () => {
    const [pickup] = routeStops([member("a"), member("b")], "a");
    expect(stopLocation(pickup)).toEqual({ ...member("b"), id: "b:pickup" });
  });

  test("a drop-off is the member's destination in the member's color", () => {
    const stops = routeStops([member("a"), member("b", "pb")], "a");
    expect(stopLocation(stops[1])).toEqual({
      ...place("pb"),
      id: "b:dropoff",
      color: "#bbb",
    });
  });
});

describe("stopAnnouncements", () => {
  const [ann, bob] = [member("Ann", "Library"), member("Bob")];
  const stops = routeStops([member("Dan"), ann, bob], "Dan");
  const moved = { current: true };
  const say = stopAnnouncements(stops, moved);
  const of = (id: string) => ({ id }) as never;

  test("names stops as the list does", () => {
    expect(stops.map(stopName)).toEqual([
      "the pickup of Ann",
      "the pickup of Bob",
      "the drop-off of Ann at Place Library",
    ]);
  });

  test("tells where the stop is as it moves, never its id", () => {
    expect(say.onDragStart({ active: of("Bob:pickup") })).toBe(
      "Picked up the pickup of Bob, stop 2 of 3.",
    );
    expect(moved.current).toBe(false);
    // Over itself right after pick-up: nothing new to say
    const self = { active: of("Bob:pickup"), over: of("Bob:pickup") };
    expect(say.onDragOver(self)).toBeUndefined();
    expect(say.onDragOver({ ...self, over: of("Ann:pickup") })).toBe(
      "The pickup of Bob is now stop 1 of 3, before the pickup of Ann.",
    );
    expect(say.onDragOver({ ...self, over: of("Ann:dropoff") })).toBe(
      "The pickup of Bob is now stop 3 of 3, after the drop-off of Ann at Place Library.",
    );
    expect(say.onDragOver(self)).toBe(
      "The pickup of Bob is back at stop 2 of 3.",
    );
    expect(say.onDragOver({ ...self, over: null })).toBe(
      "The pickup of Bob is not over the list.",
    );
  });

  test("tells where the stop ends up", () => {
    const active = of("Bob:pickup");
    expect(say.onDragEnd({ active, over: of("Ann:pickup") })).toBe(
      "Dropped the pickup of Bob at stop 1 of 3.",
    );
    expect(say.onDragEnd({ active, over: null })).toBe(
      "Dropped the pickup of Bob. The order did not change.",
    );
    expect(say.onDragCancel({ active, over: null })).toBe(
      "Cancelled. The pickup of Bob stays at stop 2 of 3.",
    );
  });

  test("a stop gone meanwhile has no position", () => {
    expect(say.onDragStart({ active: of("Gus:pickup") })).toBe(
      "Picked up a stop.",
    );
    expect(say.onDragCancel({ active: of("Gus:pickup"), over: null })).toBe(
      "Cancelled. A stop stays.",
    );
  });
});
