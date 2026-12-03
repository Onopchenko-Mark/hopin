import { beforeEach, describe, expect, test, vi } from "vitest";
import { tripApi } from "@/lib/apis/tripAPI";
import type { Participant, Trip, TripListItem } from "@/types/trip";
import {
  applyShare,
  loadTrip,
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

// A promise resolved or rejected later, to set the order responses arrive in
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
type Page = { trips: TripListItem[]; nextCursor: string | null };

// Opens a trip's detail as the app does
const open = async (id: string) => {
  vi.mocked(tripApi.get).mockResolvedValueOnce(trip(id));
  await loadTrip(id);
  vi.mocked(tripApi.get).mockClear();
};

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
    vi.mocked(tripApi.get).mockResolvedValueOnce({
      ...trip("1"),
      status: "in_progress",
    });
    await loadTrip("1");
    tripFinished("2");
    expect(tripApi.get).toHaveBeenCalledTimes(1);

    vi.mocked(tripApi.get).mockResolvedValue(trip("1"));
    tripFinished("1");
    expect(tripApi.get).toHaveBeenLastCalledWith("1");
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
    await open("1");
    useTripStore.setState({ trips: [item("1")], nextCursor: "1" });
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
    await open("1");
    let answer: (t: Trip) => void = () => {};
    vi.mocked(tripApi.get).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    resyncTrips();
    await open("2");
    answer(trip("1"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(useTripStore.getState().trip?.id).toBe("2");
  });

  test("a failed read changes nothing", async () => {
    await open("1");
    const loaded = { trips: [item("1")], nextCursor: "1", trip: trip("1") };
    useTripStore.setState(loaded);
    vi.mocked(tripApi.list).mockRejectedValue(new Error("down"));
    vi.mocked(tripApi.get).mockRejectedValue(new Error("down"));
    resyncTrips();
    await new Promise((resolve) => setTimeout(resolve));
    expect(useTripStore.getState()).toEqual(loaded);
  });
});

describe("responses arriving out of order", () => {
  test("a reload drops a Load more still in flight", async () => {
    useTripStore.setState({ trips: [item("1")], nextCursor: "1" });
    const more = deferred<Page>();
    vi.mocked(tripApi.list)
      .mockReturnValueOnce(more.promise)
      .mockResolvedValueOnce({
        trips: [item("9"), item("1")],
        nextCursor: "c",
      });
    const pending = loadTrips(true);
    await loadTrips();
    more.resolve({ trips: [item("2")], nextCursor: null });
    expect(await pending).toBe(false);
    const { trips, nextCursor } = useTripStore.getState();
    expect(trips?.map((t) => t.id)).toEqual(["9", "1"]);
    expect(nextCursor).toBe("c");
  });

  test("a Load more answered before a reload started after it is dropped", async () => {
    useTripStore.setState({ trips: [item("1")], nextCursor: "1" });
    const more = deferred<Page>();
    const reload = deferred<Page>();
    vi.mocked(tripApi.list)
      .mockReturnValueOnce(more.promise)
      .mockReturnValueOnce(reload.promise);
    const pending = loadTrips(true);
    const reloading = loadTrips();
    more.resolve({ trips: [item("2")], nextCursor: null });
    expect(await pending).toBe(false);
    expect(useTripStore.getState().trips?.map((t) => t.id)).toEqual(["1"]);
    reload.resolve({ trips: [item("9"), item("1")], nextCursor: "c" });
    expect(await reloading).toBe(true);
    const { trips, nextCursor } = useTripStore.getState();
    expect(trips?.map((t) => t.id)).toEqual(["9", "1"]);
    expect(nextCursor).toBe("c");
  });

  test("a Load more keeps a share updated meanwhile", async () => {
    useTripStore.setState({ trips: [item("1")], nextCursor: "1" });
    const more = deferred<Page>();
    vi.mocked(tripApi.list).mockReturnValueOnce(more.promise);
    const pending = loadTrips(true);
    applyShare(
      "1",
      participant("p-ben", { amountCents: 185, status: "confirmed" }),
    );
    more.resolve({ trips: [item("2")], nextCursor: null });
    expect(await pending).toBe(true);
    const { trips } = useTripStore.getState();
    expect(trips?.map((t) => t.id)).toEqual(["1", "2"]);
    expect(trips?.[0].myShare?.status).toBe("confirmed");
  });

  test("an older reload does not replace a newer one", async () => {
    const older = deferred<Page>();
    vi.mocked(tripApi.list)
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ trips: [item("2")], nextCursor: null });
    const pending = loadTrips();
    await loadTrips();
    older.resolve({ trips: [item("1")], nextCursor: null });
    expect(await pending).toBe(false);
    expect(useTripStore.getState().trips?.map((t) => t.id)).toEqual(["2"]);
  });

  test("a slower response for a trip left behind does not replace the one asked for last", async () => {
    const a = deferred<Trip>();
    vi.mocked(tripApi.get)
      .mockReturnValueOnce(a.promise)
      .mockResolvedValueOnce(trip("B"));
    const pending = loadTrip("A");
    await loadTrip("B");
    a.resolve(trip("A"));
    await pending;
    expect(useTripStore.getState().trip?.id).toBe("B");
  });

  test("a finished-trip reload for a trip left behind is dropped", async () => {
    vi.mocked(tripApi.get).mockResolvedValueOnce(trip("A"));
    await loadTrip("A");
    const reload = deferred<Trip>();
    vi.mocked(tripApi.get)
      .mockReturnValueOnce(reload.promise)
      .mockResolvedValueOnce(trip("B"));
    tripFinished("A");
    await loadTrip("B");
    reload.resolve(trip("A"));
    await new Promise((r) => setTimeout(r));
    expect(useTripStore.getState().trip?.id).toBe("B");
  });

  test("a trip finishing while another is loading does not take its place", async () => {
    vi.mocked(tripApi.get).mockResolvedValueOnce(trip("A"));
    await loadTrip("A");
    const b = deferred<Trip>();
    vi.mocked(tripApi.get).mockReturnValueOnce(b.promise);
    const pending = loadTrip("B");
    tripFinished("A");
    expect(vi.mocked(tripApi.get).mock.calls).toEqual([["A"], ["B"]]);
    b.resolve(trip("B"));
    await pending;
    expect(useTripStore.getState().trip?.id).toBe("B");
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
