import { describe, expect, test } from "vitest";
import type { User } from "@/types/user";
import { routeStops, stopLocation } from "./routeStops";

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
