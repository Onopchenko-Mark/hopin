// @vitest-environment jsdom
import { StrictMode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tripApi } from "@/lib/apis/tripAPI";
import { useTripStore } from "@/stores/TripStore";
import type { ShareStatus, TripListItem } from "@/types/trip";
import TripsPage, { backToTrips } from "./TripsTab";

vi.mock("@/lib/apis/tripAPI", () => ({ tripApi: { list: vi.fn() } }));

const item = (id: string): TripListItem => ({
  id,
  groupId: "G",
  startedAt: "2026-11-30T10:00:00Z",
  finishedAt: "2026-11-30T11:00:00Z",
  totalMeters: 10_000,
  totalCents: 600,
  isDriver: false,
  driver: { userId: "dana", name: "Dana" },
  myShare: null,
  shares: [],
});
const items = (n: number) =>
  Array.from({ length: n }, (_, i) => item(`t${i + 1}`));
const rows = () => document.querySelectorAll("[data-trip]");
const focused = () => document.activeElement?.getAttribute("data-trip");

beforeEach(() => {
  useTripStore.setState({
    trips: undefined,
    nextCursor: null,
    trip: undefined,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});

test("a driver's trip counts the shares by what is left to do", async () => {
  const share = (status: ShareStatus) => ({
    participantId: status,
    userId: null,
    name: "Rider",
    amountCents: 100,
    status,
  });
  const drove = (...statuses: ShareStatus[]): TripListItem => ({
    ...item(statuses.join() || "none"),
    isDriver: true,
    shares: statuses.map(share),
  });
  vi.mocked(tripApi.list).mockResolvedValue({
    trips: [
      drove("marked_paid", "unpaid", "unpaid"),
      drove("confirmed", "unpaid"),
      drove("confirmed", "confirmed"),
      drove(),
    ],
    nextCursor: null,
  });
  render(<TripsPage />);
  await act(async () => {});
  const summary = (i: number) => rows()[i].textContent;
  expect(summary(0)).toContain("1 awaiting your confirmation, 2 unpaid");
  expect(summary(1)).toContain("1 unpaid, 1 paid");
  expect(summary(2)).toContain("All paid");
  expect(summary(3)).toContain("Nobody owes anything");
});

test("a fresh open loads the first page", async () => {
  vi.mocked(tripApi.list).mockResolvedValue({
    trips: items(2),
    nextCursor: null,
  });
  render(<TripsPage />);
  await act(async () => {});
  expect(tripApi.list).toHaveBeenCalledTimes(1);
  expect(tripApi.list).toHaveBeenCalledWith(null);
  expect(rows()).toHaveLength(2);
});

test.each(['a"]', "a\\", '"'])(
  "returning from a trip with the id %s from the URL shows the list",
  async (id) => {
    vi.mocked(tripApi.list).mockResolvedValue({
      trips: [item("t1")],
      nextCursor: null,
    });
    backToTrips(id);
    render(<TripsPage />);
    await act(async () => {});
    expect(rows()).toHaveLength(1);
    expect(focused()).toBeFalsy();
  },
);

test("returning from a trip keeps every loaded page and focuses its row", async () => {
  useTripStore.setState({ trips: items(60), nextCursor: "t60" });
  backToTrips("t45");
  render(
    <StrictMode>
      <TripsPage />
    </StrictMode>,
  );
  await act(async () => {});
  expect(tripApi.list).not.toHaveBeenCalled();
  expect(rows()).toHaveLength(60);
  expect(focused()).toBe("t45");
  expect(screen.getByText("Load more")).toBeTruthy();
});

test("returning with no list loaded loads the first page", async () => {
  vi.mocked(tripApi.list).mockResolvedValue({
    trips: items(20),
    nextCursor: "t20",
  });
  backToTrips("t3");
  render(<TripsPage />);
  await act(async () => {});
  expect(tripApi.list).toHaveBeenCalledWith(null);
  expect(focused()).toBe("t3");
});

test("Load more focuses the first new row", async () => {
  vi.mocked(tripApi.list)
    .mockResolvedValueOnce({ trips: [item("t1")], nextCursor: "c" })
    .mockResolvedValueOnce({ trips: [item("t2")], nextCursor: null });
  render(<TripsPage />);
  fireEvent.click(await screen.findByText("Load more"));
  await act(async () => {});
  expect(tripApi.list).toHaveBeenLastCalledWith("c");
  expect(focused()).toBe("t2");
});

test("no trips yet sits one level below the account window's title", async () => {
  vi.mocked(tripApi.list).mockResolvedValue({ trips: [], nextCursor: null });
  render(<TripsPage />);
  expect(
    await screen.findByRole("heading", { level: 3, name: "No trips yet" }),
  ).toBeTruthy();
});
