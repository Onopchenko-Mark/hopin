import { expect, test } from "vitest";
import { formatKm, formatMinutes } from "./TripParts";

test("formatKm shows kilometres with one decimal", () => {
  expect(formatKm(12_050)).toBe("12.1 km");
  expect(formatKm(200)).toBe("0.2 km");
});

test("formatMinutes rounds to the nearest minute, at least 1", () => {
  expect(formatMinutes(0)).toBe("0 min");
  expect(formatMinutes(20)).toBe("1 min");
  expect(formatMinutes(61)).toBe("1 min");
  expect(formatMinutes(90)).toBe("2 min");
  expect(formatMinutes(3600)).toBe("60 min");
});
