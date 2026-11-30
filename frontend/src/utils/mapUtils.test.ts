import polyline from "@mapbox/polyline";
import { expect, test } from "vitest";
import { findClosestIndex, routeLine } from "./mapUtils";

// Toronto, [lng, lat] like GeoJSON
const path: [number, number][] = [
  [-79.387057, 43.642567],
  [-79.380341, 43.653908],
  [-79.395513, 43.667711],
];

const route = (geometry: string) => ({
  geometry,
  distance: 0,
  duration: 0,
  checkpoints: [],
});

test("routeLine decodes a polyline6 path into [lng, lat] positions", () => {
  // polyline takes [lat, lng]; Mapbox encodes with 6 decimals
  const geometry = polyline.encode(
    path.map(([lng, lat]) => [lat, lng]),
    6,
  );
  const line = routeLine(route(geometry));
  expect(line.type).toBe("Feature");
  expect(line.geometry.type).toBe("LineString");
  expect(line.geometry.coordinates).toEqual(path);
});

test("routeLine keeps the full 6-decimal precision", () => {
  // Decoding polyline6 with the default precision 5 would be 10x off
  const geometry = polyline.encode([[43.000001, -79.000001]], 6);
  expect(routeLine(route(geometry)).geometry.coordinates).toEqual([
    [-79.000001, 43.000001],
  ]);
});

test("findClosestIndex finds the path point nearest a position", () => {
  expect(findClosestIndex(path, { latitude: 43.654, longitude: -79.38 })).toBe(
    1,
  );
  expect(findClosestIndex(path, { latitude: 43.7, longitude: -79.4 })).toBe(2);
});
