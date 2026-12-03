// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tripApi } from "@/lib/apis/tripAPI";
import { useTripStore } from "@/stores/TripStore";
import { useUserStore } from "@/stores/UserStore";
import type { Trip } from "@/types/trip";
import TripDetail from "./TripDetail";

vi.mock("@/lib/apis/tripAPI", () => ({
  tripApi: { list: vi.fn(), get: vi.fn(), updateShare: vi.fn() },
}));

// A trip in progress, driven by someone named after it
const trip = (id: string): Trip => ({
  id,
  groupId: "G",
  status: "in_progress",
  startedAt: "2026-11-30T10:00:00Z",
  finishedAt: null,
  participants: [
    {
      id: `p-${id}`,
      isDriver: true,
      removed: false,
      userId: `driver-${id}`,
      name: `Driver ${id}`,
      avatar: null,
      color: "#123456",
      share: null,
    },
  ],
  totalMeters: 0,
  gasPrice: null,
  fuelEfficiency: null,
  extras: [],
  legs: [],
  computedTotalCents: null,
  totalCents: null,
  driverCents: null,
});

const later = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  useUserStore.setState({ user: { id: "u1", name: "Ann", color: "#123456" } });
  useTripStore.setState({
    trips: undefined,
    nextCursor: null,
    trip: undefined,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("a slower response for the trip left does not hide the one shown", async () => {
  const a = later<Trip>();
  vi.mocked(tripApi.get)
    .mockReturnValueOnce(a.promise)
    .mockResolvedValueOnce(trip("B"));
  const { rerender } = render(<TripDetail id="A" />);
  rerender(<TripDetail id="B" />);
  expect(await screen.findByText("Driven by Driver B")).toBeTruthy();
  await act(async () => a.resolve(trip("A")));
  expect(screen.getByText("Driven by Driver B")).toBeTruthy();
  expect(screen.queryByText("Loading...")).toBeNull();
});

test("a failure for the trip left does not show on the one shown", async () => {
  const a = later<Trip>();
  vi.mocked(tripApi.get)
    .mockReturnValueOnce(a.promise)
    .mockResolvedValueOnce(trip("B"));
  const { rerender } = render(<TripDetail id="A" />);
  rerender(<TripDetail id="B" />);
  await screen.findByText("Driven by Driver B");
  await act(async () => a.reject(new Error("Trip not found.")));
  expect(screen.queryByRole("alert")).toBeNull();
});
