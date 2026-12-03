// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { Participant, Trip } from "@/types/trip";
import TripBreakdown from "./TripBreakdown";

const person = (
  name: string,
  share: Participant["share"],
  isDriver = false,
): Participant => ({
  id: name.toLowerCase(),
  isDriver,
  removed: false,
  userId: name.toLowerCase(),
  name,
  avatar: null,
  color: "#123456",
  share,
});

const trip = (over: Partial<Trip> = {}): Trip => ({
  id: "T",
  groupId: "G",
  status: "finished",
  startedAt: "2026-11-30T10:00:00Z",
  finishedAt: "2026-11-30T11:00:00Z",
  participants: [
    person("Dana", null, true),
    person("Ben", { amountCents: 50, status: "unpaid" }),
    person("Cal", { amountCents: 50, status: "unpaid" }),
  ],
  totalMeters: 10_000,
  gasPrice: 1.5,
  fuelEfficiency: 8,
  extras: [],
  legs: [
    {
      from: "A",
      to: "B",
      meters: 10_000,
      costCents: 150,
      aboard: ["dana", "ben", "cal"],
    },
  ],
  computedTotalCents: 150,
  totalCents: 150,
  driverCents: 50,
  ...over,
});

afterEach(cleanup);

test.each([
  [1.5, "$1.50"],
  [2, "$2.00"],
  [1.459, "$1.459"],
])("shows a gas price of %s as %s per litre", (gasPrice, shown) => {
  render(<TripBreakdown trip={trip({ gasPrice })} />);
  expect(
    screen.getByText(`Fuel at ${shown}/L and 8 L/100km.`, { exact: false }),
  ).toBeTruthy();
});

const note = /costs before that/;
const rowShows = (...amounts: string[]) => {
  const row = screen.getByText("to B").closest("tr");
  for (const a of amounts) expect(row?.textContent).toContain(a);
};

test.each([
  [75, "$0.75"],
  [0, "$0.00"],
])(
  "a total of %s cents set by the driver says the legs show costs before it",
  (totalCents, shown) => {
    render(<TripBreakdown trip={trip({ totalCents })} />);
    const text = screen.getByText(note, { exact: false }).textContent;
    expect(text).toContain(`set the total to ${shown}`);
    expect(text).toContain("instead of the computed $1.50");
    rowShows("$1.50", "$0.50");
  },
);

test("a computed total adds no override note", () => {
  render(<TripBreakdown trip={trip()} />);
  expect(screen.queryByText(note)).toBeNull();
  rowShows("$1.50", "$0.50");
});
