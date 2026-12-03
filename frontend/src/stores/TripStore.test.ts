import { beforeEach, describe, expect, test, vi } from "vitest";
import { tripApi } from "@/lib/apis/tripAPI";
import type { Participant, Trip, TripListItem } from "@/types/trip";
import {
  applyShare,
  loadTrips,
  resyncTrips,
  tripFinished,
  updateShare,
  useTripStore,
} from "./TripStore";

vi.mock("@/lib/apis/tripAPI", () => ({
  tripApi: { list: vi.fn(), get: vi.fn(), updateShare: vi.fn() },
}));

const item = (id: string): TripListItem => ({
  id,
  groupId: "G",
  startedAt: "2026-11-30T10:00:00Z",
  finishedAt: "2026-11-30T11:00:00Z",
  totalMeters: 10_000,
  totalCents: 600,
  isDriver: false,
  driver: { userId: "dana", name: "Dana" },
  myShare: { participantId: "p-ben", amountCents: 185, status: "unpaid" },
  shares: [
    {
      participantId: "p-ben",
      userId: "ben",
      name: "Ben",
      amountCents: 185,
      status: "unpaid",
    },
    {
      participantId: "p-cal",
      userId: "cal",
      name: "Cal",
      amountCents: 50,
      status: "unpaid",
    },
  ],
});

const participant = (
  id: string,
  share: Participant["share"],
  isDriver = false,
): Participant => ({
  id,
  isDriver,
  removed: false,
  userId: id.slice(2),
  name: id.slice(2),
  avatar: null,
  color: "#123456",
  share,
});

const trip = (id: string): Trip => ({
  id,
  groupId: "G",
  status: "finished",
  startedAt: "2026-11-30T10:00:00Z",
  finishedAt: "2026-11-30T11:00:00Z",
  participants: [
    participant("p-dana", null, true),
    participant("p-ben", { amountCents: 185, status: "unpaid" }),
  ],
  totalMeters: 10_000,
  gasPrice: 1.5,
  fuelEfficiency: 8,
  extras: [],
  legs: [],
  computedTotalCents: 600,
  totalCents: 600,
  driverCents: 415,
});

beforeEach(() => {
  vi.clearAllMocks();
  useTripStore.setState({
    trips: undefined,
    nextCursor: null,
    trip: undefined,
  });
});

describe("loadTrips", () => {
  test("loads the first page, then appends the next", async () => {
    vi.mocked(tripApi.list)
      .mockResolvedValueOnce({ trips: [item("1")], nextCursor: "1" })
      .mockResolvedValueOnce({ trips: [item("2")], nextCursor: null });
    await loadTrips();
    expect(tripApi.list).toHaveBeenLastCalledWith(null);
    await loadTrips(true);
    expect(tripApi.list).toHaveBeenLastCalledWith("1");
    const { trips, nextCursor } = useTripStore.getState();
    expect(trips?.map((t) => t.id)).toEqual(["1", "2"]);
    expect(nextCursor).toBeNull();
  });

  test("a finished trip reloads a loaded list only", async () => {
    tripFinished("2");
    expect(tripApi.list).not.toHaveBeenCalled();

    useTripStore.setState({ trips: [item("1")], nextCursor: null });
    vi.mocked(tripApi.list).mockResolvedValue({
      trips: [item("2"), item("1")],
      nextCursor: null,
    });
    tripFinished("2");
    await vi.waitFor(() =>
      expect(useTripStore.getState().trips?.map((t) => t.id)).toEqual([
        "2",
        "1",
      ]),
    );
  });

  test("a finished trip that is open is reloaded with its costs", async () => {
    useTripStore.setState({ trip: { ...trip("1"), status: "in_progress" } });
    tripFinished("2");
    expect(tripApi.get).not.toHaveBeenCalled();

    vi.mocked(tripApi.get).mockResolvedValue(trip("1"));
    tripFinished("1");
    expect(tripApi.get).toHaveBeenCalledWith("1");
    await vi.waitFor(() =>
      expect(useTripStore.getState().trip?.status).toBe("finished"),
    );
  });
});

describe("resyncTrips", () => {
  test("reads nothing when nothing is loaded", () => {
    resyncTrips();
    expect(tripApi.list).not.toHaveBeenCalled();
    expect(tripApi.get).not.toHaveBeenCalled();
  });

  test("re-reads the list's first page and the open trip", async () => {
    useTripStore.setState({
      trips: [item("1")],
      nextCursor: "1",
      trip: trip("1"),
    });
    vi.mocked(tripApi.list).mockResolvedValue({
      trips: [item("2"), item("1")],
      nextCursor: null,
    });
    const confirmed = {
      ...trip("1"),
      participants: [
        participant("p-dana", null, true),
        participant("p-ben", { amountCents: 185, status: "confirmed" }),
      ],
    };
    vi.mocked(tripApi.get).mockResolvedValue(confirmed);
    resyncTrips();
    expect(tripApi.list).toHaveBeenCalledWith(null);
    expect(tripApi.get).toHaveBeenCalledWith("1");
    await vi.waitFor(() =>
      expect(useTripStore.getState()).toMatchObject({
        trips: [item("2"), item("1")],
        nextCursor: null,
        trip: confirmed,
      }),
    );
  });

  test("keeps a trip opened before the answer came", async () => {
    useTripStore.setState({ trip: trip("1") });
    let answer: (t: Trip) => void = () => {};
    vi.mocked(tripApi.get).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    resyncTrips();
    useTripStore.setState({ trip: trip("2") });
    answer(trip("1"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(useTripStore.getState().trip?.id).toBe("2");
  });

  test("a failed read changes nothing", async () => {
    const loaded = { trips: [item("1")], nextCursor: "1", trip: trip("1") };
    useTripStore.setState(loaded);
    vi.mocked(tripApi.list).mockRejectedValue(new Error("down"));
    vi.mocked(tripApi.get).mockRejectedValue(new Error("down"));
    resyncTrips();
    await new Promise((resolve) => setTimeout(resolve));
    expect(useTripStore.getState()).toEqual(loaded);
  });
});

describe("applyShare", () => {
  test("updates the share in the list and in the open trip", () => {
    useTripStore.setState({ trips: [item("1"), item("2")], trip: trip("1") });
    const ben = participant("p-ben", {
      amountCents: 185,
      status: "marked_paid",
    });
    applyShare("1", ben);

    const { trips, trip: open } = useTripStore.getState();
    expect(trips?.[0].myShare?.status).toBe("marked_paid");
    expect(trips?.[0].shares.map((s) => s.status)).toEqual([
      "marked_paid",
      "unpaid",
    ]);
    // Another trip with the same participant id is left alone
    expect(trips?.[1].myShare?.status).toBe("unpaid");
    expect(open?.participants[1]).toEqual(ben);
    expect(open?.participants[0].share).toBeNull();
  });

  test("leaves another open trip and the driver's own list alone", () => {
    const driven = { ...item("1"), isDriver: true, myShare: null };
    useTripStore.setState({ trips: [driven], trip: trip("2") });
    applyShare(
      "1",
      participant("p-cal", { amountCents: 50, status: "marked_paid" }),
    );
    const { trips, trip: open } = useTripStore.getState();
    expect(trips?.[0].myShare).toBeNull();
    expect(trips?.[0].shares[1].status).toBe("marked_paid");
    expect(open).toEqual(trip("2"));
  });

  test("updateShare applies what the API answers", async () => {
    useTripStore.setState({ trip: trip("1") });
    const confirmed = participant("p-ben", {
      amountCents: 185,
      status: "confirmed",
    });
    vi.mocked(tripApi.updateShare).mockResolvedValue(confirmed);
    await updateShare("1", "p-ben", "confirmed");
    expect(tripApi.updateShare).toHaveBeenCalledWith("1", "p-ben", "confirmed");
    expect(useTripStore.getState().trip?.participants[1]).toEqual(confirmed);
  });

  // Ben marks his share paid; events arrive before the answer does
  test.each([
    ["the driver's confirm", [["p-ben", "confirmed"]], "confirmed"],
    [
      "the mark and the driver's decline",
      [
        ["p-ben", "marked_paid"],
        ["p-ben", "unpaid"],
      ],
      "unpaid",
    ],
    ["only another's change", [["p-cal", "confirmed"]], "marked_paid"],
  ] as const)(
    "updateShare after %s shows the newest",
    async (_, events, status) => {
      useTripStore.setState({ trip: trip("1") });
      let answer!: (p: Participant) => void;
      vi.mocked(tripApi.updateShare).mockReturnValue(
        new Promise((resolve) => (answer = resolve)),
      );
      const updating = updateShare("1", "p-ben", "marked_paid");
      for (const [id, s] of events) {
        applyShare("1", participant(id, { amountCents: 50, status: s }));
      }
      answer(participant("p-ben", { amountCents: 185, status: "marked_paid" }));
      await updating;
      const shown = useTripStore.getState().trip?.participants[1].share;
      expect(shown?.status).toBe(status);
    },
  );
});
