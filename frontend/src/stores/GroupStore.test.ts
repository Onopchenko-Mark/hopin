import { beforeEach, describe, expect, test, vi } from "vitest";
import type { User } from "@/types/user";
import type { ActiveTrip } from "@/types/trip";
import toast from "react-hot-toast";
import { fetchRoute } from "@/lib/apis/directionsAPI";
import { groupApi } from "@/lib/apis/groupAPI";
import {
  confirmTripCancel,
  createGroupRoute,
  endActiveTrip,
  setActiveTrip,
  updateGroupMember,
  useGroupStore,
} from "./GroupStore";
import { answer, useQuestion } from "@/lib/confirm";

// The map and the API are not part of these tests
vi.mock("./MapStore", () => ({ clearRoute: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));
vi.mock("@/lib/apis/groupAPI", () => ({
  groupApi: {
    updateGroupRoute: vi.fn(),
    leaveGroup: vi.fn(),
    becomeDriver: vi.fn(),
    unbecomeDriver: vi.fn(),
    getUserGroup: vi.fn(),
  },
}));
vi.mock("@/lib/apis/directionsAPI", () => ({ fetchRoute: vi.fn() }));

const member = (id: string): User => ({
  id,
  name: id,
  color: "#000000",
  location: { latitude: 43.6, longitude: -79.4 },
});

describe("updateGroupMember", () => {
  beforeEach(() => {
    const driver = member("d");
    useGroupStore.setState({
      group: {
        id: "G",
        owner: driver,
        driver,
        members: [driver, member("a")],
        route: null,
      },
    });
  });

  test("updates the driver both as driver and as a member", () => {
    const location = { latitude: 44, longitude: -80 };
    updateGroupMember({ ...member("d"), location });
    const { group } = useGroupStore.getState();
    expect(group?.driver?.location).toEqual(location);
    expect(group?.members.find((m) => m.id === "d")?.location).toEqual(
      location,
    );
    expect(group?.members.find((m) => m.id === "a")?.location).toEqual(
      member("a").location,
    );
  });

  test("a new or cleared destination puts the route out of date", () => {
    useGroupStore.setState({ isRouteUpToDate: true });
    updateGroupMember({ ...member("a"), name: "renamed" });
    expect(useGroupStore.getState().isRouteUpToDate).toBe(true);
    const destination = {
      id: "place",
      name: "Library",
      color: "#000000",
      location: { latitude: 1, longitude: 1 },
    };
    updateGroupMember({ ...member("a"), destination });
    expect(useGroupStore.getState().isRouteUpToDate).toBe(false);
    useGroupStore.setState({ isRouteUpToDate: true });
    updateGroupMember({ ...member("a"), destination: null });
    expect(useGroupStore.getState().isRouteUpToDate).toBe(false);
  });

  test("updating a passenger leaves the driver as is", () => {
    updateGroupMember({ ...member("a"), name: "renamed" });
    const { group } = useGroupStore.getState();
    expect(group?.members.map((m) => m.name)).toEqual(["d", "renamed"]);
    expect(group?.driver?.name).toBe("d");
  });
});

describe("the trip in progress", () => {
  const trip = (id: string): ActiveTrip => ({
    id,
    startedAt: "2026-11-30T10:00:00Z",
    stops: [],
    doneStops: 0,
    resumeFrom: null,
    participants: [],
  });

  beforeEach(() => {
    const driver = member("d");
    useGroupStore.setState({
      group: { id: "G", owner: driver, driver, members: [driver], route: null },
    });
  });

  test("starts and ends", () => {
    setActiveTrip(trip("T1"));
    expect(useGroupStore.getState().group?.activeTrip?.id).toBe("T1");
    endActiveTrip("T1");
    expect(useGroupStore.getState().group?.activeTrip).toBeNull();
  });

  test("the end of an older trip leaves the current one", () => {
    setActiveTrip(trip("T2"));
    endActiveTrip("T1");
    expect(useGroupStore.getState().group?.activeTrip?.id).toBe("T2");
  });

  test("stopping driving or leaving asks first only during a trip", async () => {
    const action = { title: "Stop driving?", confirmText: "Stop driving" };
    expect(confirmTripCancel(action)).toBe(true);
    expect(useQuestion.getState().asked).toBeNull();

    setActiveTrip(trip("T1"));
    const answered = confirmTripCancel(action);
    const asked = useQuestion.getState().asked!;
    expect(asked.title).toBe("Stop driving?");
    expect(asked.message).toMatch(/cancels the trip in progress/);
    answer(asked.id, true);
    await expect(answered).resolves.toBe(true);
  });

  test("a new route measures the drive since the last stop done", async () => {
    const start = { latitude: 1, longitude: 1 };
    const benAt = { latitude: 2, longitude: 2 };
    setActiveTrip({ ...trip("T1"), resumeFrom: start });
    const route = { geometry: "", distance: 1, duration: 1, checkpoints: [] };
    vi.mocked(fetchRoute).mockImplementation(async () => ({
      ...route,
      distance: 500,
    }));
    const driver = member("d");
    const stop = { ...member("a"), id: "a:pickup" };

    await createGroupRoute([driver, stop]);
    // From the trip's start to the driver while no stop is done
    expect(fetchRoute).toHaveBeenLastCalledWith([
      { ...driver, location: start },
      driver,
    ]);
    expect(groupApi.updateGroupRoute).toHaveBeenLastCalledWith(
      "G",
      expect.objectContaining({ drivenMeters: 500 }),
    );

    setActiveTrip({ ...trip("T1"), doneStops: 1, resumeFrom: benAt });
    await createGroupRoute([driver, stop]);
    expect(fetchRoute).toHaveBeenLastCalledWith([
      { ...driver, location: benAt },
      driver,
    ]);
  });

  test("a route without a point to measure from has no drive since", async () => {
    vi.mocked(fetchRoute).mockClear();
    const { resumeFrom, ...seen } = trip("T1");
    expect(resumeFrom).toBeNull();
    setActiveTrip(seen);
    vi.mocked(fetchRoute).mockResolvedValue({
      geometry: "",
      distance: 500,
      duration: 1,
      checkpoints: [],
    });
    const driver = member("d");
    await createGroupRoute([driver, { ...member("a"), id: "a:pickup" }]);
    expect(fetchRoute).toHaveBeenCalledTimes(1);
    expect(groupApi.updateGroupRoute).toHaveBeenLastCalledWith(
      "G",
      expect.not.objectContaining({ drivenMeters: expect.anything() }),
    );
  });

  test("does nothing without a group", () => {
    useGroupStore.setState({ group: undefined });
    setActiveTrip(trip("T1"));
    endActiveTrip("T1");
    expect(useGroupStore.getState().group).toBeUndefined();
  });
});

describe("setGroupRoute", () => {
  beforeEach(() => {
    const driver = member("d");
    useGroupStore.setState({
      group: { id: "G", owner: driver, driver, members: [driver], route: null },
      isRouteUpToDate: false,
    });
  });

  test("a cleared route keeps the route out of date", () => {
    useGroupStore.getState().setGroupRoute(null);
    expect(useGroupStore.getState().isRouteUpToDate).toBe(false);
  });

  test("a new route is up to date", () => {
    const route = { geometry: "", distance: 1, duration: 1, checkpoints: [] };
    useGroupStore.getState().setGroupRoute(route);
    expect(useGroupStore.getState().group?.route).toEqual(route);
    expect(useGroupStore.getState().isRouteUpToDate).toBe(true);
  });
});

describe("createGroupRoute", () => {
  test("a failed clear of the route says so instead of throwing", async () => {
    const driver = member("d");
    useGroupStore.setState({
      group: { id: "G", owner: driver, driver, members: [driver], route: null },
    });
    groupApi.updateGroupRoute = vi.fn().mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(createGroupRoute([driver])).resolves.toBeUndefined();
    // The server's reason is shown
    expect(toast.error).toHaveBeenCalledWith("down");
  });
});

describe("leaving and changing the driver", () => {
  const [d, a] = [member("d"), member("a")];
  const group = {
    id: "G",
    owner: d,
    driver: null,
    members: [d, a],
    route: null,
  };
  // A request that answers when the test says so
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The new driver's route is not part of these tests
    vi.mocked(groupApi.updateGroupRoute).mockResolvedValue(undefined as never);
    vi.mocked(fetchRoute).mockResolvedValue({} as never);
    useGroupStore.setState({ group, pendingAction: null });
  });

  test("a second leave while one is in flight sends nothing", async () => {
    const reply = deferred<void>();
    vi.mocked(groupApi.leaveGroup).mockReturnValue(reply.promise as never);
    const first = useGroupStore.getState().leaveGroup();
    await expect(useGroupStore.getState().leaveGroup()).resolves.toBe(false);
    expect(useGroupStore.getState().pendingAction).toBe("leave");
    reply.resolve();
    await expect(first).resolves.toBe(true);
    expect(groupApi.leaveGroup).toHaveBeenCalledExactlyOnceWith("G", undefined);
    expect(useGroupStore.getState()).toMatchObject({
      group: undefined,
      pendingAction: null,
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(groupApi.getUserGroup).not.toHaveBeenCalled();
  });

  test("a second become or stop driving while one is in flight sends nothing", async () => {
    const becoming = deferred<unknown>();
    vi.mocked(groupApi.becomeDriver).mockReturnValue(becoming.promise as never);
    const first = useGroupStore.getState().becomeDriver();
    await expect(useGroupStore.getState().becomeDriver()).resolves.toBe(false);
    becoming.resolve({ ...group, driver: d });
    await expect(first).resolves.toBe(true);
    expect(groupApi.becomeDriver).toHaveBeenCalledOnce();

    const stopping = deferred<unknown>();
    vi.mocked(groupApi.unbecomeDriver).mockReturnValue(
      stopping.promise as never,
    );
    const stop = useGroupStore.getState().unbecomeDriver();
    await useGroupStore.getState().unbecomeDriver();
    stopping.resolve(group);
    await stop;
    expect(groupApi.unbecomeDriver).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
    expect(groupApi.getUserGroup).not.toHaveBeenCalled();
    expect(useGroupStore.getState().pendingAction).toBeNull();
  });

  test("a failed leave says why and re-reads the group", async () => {
    const now = { ...group, members: [d, a, member("b")] };
    vi.mocked(groupApi.leaveGroup).mockRejectedValue(
      new Error("You are not a member of this group"),
    );
    vi.mocked(groupApi.getUserGroup).mockResolvedValue(now);
    await expect(useGroupStore.getState().leaveGroup()).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      "You are not a member of this group",
    );
    expect(useGroupStore.getState()).toMatchObject({
      group: now,
      pendingAction: null,
    });

    vi.mocked(groupApi.leaveGroup).mockRejectedValue("x");
    await useGroupStore.getState().leaveGroup();
    expect(toast.error).toHaveBeenLastCalledWith(
      "Failed to leave group. Please try again.",
    );
  });

  test("a failed stop driving says why and re-reads the group", async () => {
    vi.mocked(groupApi.unbecomeDriver).mockRejectedValue(
      new Error("You are not the driver of this group"),
    );
    vi.mocked(groupApi.getUserGroup).mockResolvedValue(group);
    await useGroupStore.getState().unbecomeDriver();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "You are not the driver of this group",
    );
    expect(groupApi.getUserGroup).toHaveBeenCalledOnce();
    expect(useGroupStore.getState().pendingAction).toBeNull();
  });

  test("leaving without a group sends nothing", async () => {
    useGroupStore.setState({ group: undefined });
    await expect(useGroupStore.getState().leaveGroup()).resolves.toBe(false);
    expect(groupApi.leaveGroup).not.toHaveBeenCalled();
  });
});
