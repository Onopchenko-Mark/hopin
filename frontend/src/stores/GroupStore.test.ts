import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Group, User } from "@/types/user";
import type { ActiveTrip, Participant } from "@/types/trip";
import toast from "react-hot-toast";
import { fetchRoute } from "@/lib/apis/directionsAPI";
import { groupApi } from "@/lib/apis/groupAPI";
import { clearRoute } from "./MapStore";
import {
  confirmTripCancel,
  createGroupRoute,
  addGroupMember,
  endActiveTrip,
  getUserGroup,
  noteGroupEvent,
  resyncGroup,
  setActiveTrip,
  updateActiveTrip,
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
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    removeMember: vi.fn(),
    newJoinCode: vi.fn(),
  },
}));
vi.mock("@/lib/apis/directionsAPI", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRoute: vi.fn(),
}));

// The server saves the route and replies with the group
beforeEach(() => {
  vi.mocked(groupApi.updateGroupRoute).mockImplementation(async (_, route) => ({
    ...useGroupStore.getState().group!,
    route,
  }));
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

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
        joinCode: "JOIN-CODE",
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

  test("a location-only update keeps the destination", () => {
    const destination = {
      id: "place",
      name: "Library",
      color: "#000000",
      location: { latitude: 1, longitude: 1 },
    };
    updateGroupMember({ ...member("a"), destination });
    useGroupStore.setState({ isRouteUpToDate: true });
    const location = { latitude: 44, longitude: -80 };
    updateGroupMember({ id: "a", location });
    const a = useGroupStore.getState().group?.members.find((m) => m.id === "a");
    expect(a).toMatchObject({ name: "a", location, destination });
    expect(useGroupStore.getState().isRouteUpToDate).toBe(true);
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
    revision: 0,
    resumeFrom: null,
    participants: [],
  });

  beforeEach(() => {
    const driver = member("d");
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: driver,
        driver,
        members: [driver],
        route: null,
      },
    });
  });

  test("starts and ends", () => {
    setActiveTrip(trip("T1"));
    expect(useGroupStore.getState().group?.activeTrip?.id).toBe("T1");
    endActiveTrip("T1");
    expect(useGroupStore.getState().group?.activeTrip).toBeNull();
  });

  test("a member's new name, photo and color reach their trip copy", () => {
    const rider = (userId: string | null, name: string): Participant => ({
      id: `p-${name}`,
      isDriver: false,
      removed: false,
      userId,
      name,
      avatar: null,
      color: "#000000",
      share: null,
    });
    const before = {
      ...trip("T1"),
      participants: [rider("d", "d"), rider("a", "a"), rider(null, "Gone")],
    };
    setActiveTrip(before);
    updateGroupMember({
      id: "a",
      name: "renamed",
      avatar: "/a.png",
      color: "#ff0000",
    });
    expect(useGroupStore.getState().group?.activeTrip?.participants).toEqual([
      before.participants[0],
      {
        ...before.participants[1],
        name: "renamed",
        avatar: "/a.png",
        color: "#ff0000",
      },
      before.participants[2],
    ]);

    // Nothing the trip shows changed, or the member is not on it
    const now = useGroupStore.getState().group?.activeTrip;
    updateGroupMember({ id: "a", location: { latitude: 1, longitude: 1 } });
    updateGroupMember({ id: "x", name: "x" });
    expect(useGroupStore.getState().group?.activeTrip).toBe(now);
  });

  test("a member update without a trip leaves none", () => {
    updateGroupMember({ id: "d", name: "renamed" });
    expect(useGroupStore.getState().group?.activeTrip).toBeUndefined();
  });

  test("an update older than the trip shown is dropped", () => {
    setActiveTrip({ ...trip("T1"), revision: 2 });
    const update = (revision: number) => {
      updateActiveTrip({ ...trip("T1"), revision, doneStops: revision });
      return useGroupStore.getState().group?.activeTrip?.doneStops;
    };
    expect(update(1)).toBe(0);
    expect(update(2)).toBe(2);
    expect(update(3)).toBe(3);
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

  test("a new route shows the trip's new order without waiting for its event", async () => {
    setActiveTrip(trip("T1"));
    vi.mocked(fetchRoute).mockResolvedValue({
      geometry: "",
      distance: 1,
      duration: 1,
      checkpoints: [],
    });
    const rerouted: ActiveTrip = {
      ...trip("T1"),
      stops: [
        { id: "a:pickup", participantId: "pa", kind: "pickup", name: null },
      ],
    };
    const group = useGroupStore.getState().group!;
    vi.mocked(groupApi.updateGroupRoute).mockResolvedValue({
      ...group,
      activeTrip: rerouted,
    });
    await createGroupRoute([member("d"), { ...member("a"), id: "a:pickup" }]);
    expect(useGroupStore.getState().group?.activeTrip).toEqual(rerouted);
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
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: driver,
        driver,
        members: [driver],
        route: null,
      },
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
  const driver = member("d");
  const unlocated = (id: string) => ({ ...member(id), location: null });
  beforeEach(() => {
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: driver,
        driver,
        members: [driver],
        route: null,
      },
      isRouteUpToDate: false,
    });
  });

  test("a failed clear of the route says so instead of throwing", async () => {
    vi.mocked(groupApi.updateGroupRoute).mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(createGroupRoute([driver])).resolves.toBe(false);
    // The server's reason is shown
    expect(toast.error).toHaveBeenCalledWith("down");
    // Update route stays for another try
    expect(useGroupStore.getState().isRouteUpToDate).toBe(false);
  });

  test.each([
    ["the directions", fetchRoute],
    ["saving the route", groupApi.updateGroupRoute],
  ])("a failure of %s leaves the route out of date", async (_, failing) => {
    useGroupStore.setState({ isRouteUpToDate: true });
    vi.mocked(fetchRoute).mockResolvedValue({
      geometry: "",
      distance: 1,
      duration: 1,
      checkpoints: [],
    });
    vi.mocked(failing).mockRejectedValue(new Error("No route found"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      createGroupRoute([driver, { ...member("a"), id: "a:pickup" }]),
    ).resolves.toBe(false);
    expect(useGroupStore.getState().isRouteUpToDate).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("No route found");
  });

  test.each([
    ["only the driver has a location", [driver, unlocated("a:pickup")]],
    [
      "only one stop has a location",
      [unlocated("d"), { ...member("a"), id: "a:pickup" }],
    ],
    ["nobody has a location", [unlocated("d"), unlocated("a:pickup")]],
  ])("clears the route when %s", async (_, checkpoints) => {
    useGroupStore.setState((s) => ({
      group: {
        ...s.group!,
        route: { geometry: "", distance: 1, duration: 1, checkpoints: [] },
      },
    }));
    await expect(createGroupRoute(checkpoints)).resolves.toBe(true);
    expect(fetchRoute).not.toHaveBeenCalled();
    expect(groupApi.updateGroupRoute).toHaveBeenCalledWith("G", null);
    expect(clearRoute).toHaveBeenCalledWith("group");
    // Also without the socket echo
    expect(useGroupStore.getState().group?.route).toBeNull();
    expect(useGroupStore.getState().isRouteUpToDate).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });

  test("routes through two located places, skipping the rest", async () => {
    const route = { geometry: "", distance: 1, duration: 1, checkpoints: [] };
    vi.mocked(fetchRoute).mockResolvedValue(route);
    const stops = [unlocated("d"), unlocated("a:pickup"), member("b:pickup")];
    await expect(
      createGroupRoute([...stops, member("c:pickup")]),
    ).resolves.toBe(true);
    expect(fetchRoute).toHaveBeenCalled();
    expect(groupApi.updateGroupRoute).toHaveBeenCalledWith("G", route);
  });

  test("during a trip, keeps the stops left until the driver is located", async () => {
    setActiveTrip({
      id: "T1",
      startedAt: "",
      stops: [],
      doneStops: 0,
      resumeFrom: null,
      participants: [],
      revision: 0,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await createGroupRoute([unlocated("d"), member("a:dropoff")]);
    expect(groupApi.updateGroupRoute).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/Share your location first/),
    );
  });

  test("applies the saved route and trip without the socket echo", async () => {
    const route = { geometry: "", distance: 1, duration: 1, checkpoints: [] };
    const saved = { ...route, distance: 2 };
    const trip: ActiveTrip = {
      id: "T1",
      startedAt: "",
      stops: [],
      doneStops: 0,
      resumeFrom: null,
      participants: [],
      revision: 0,
    };
    setActiveTrip(trip);
    const rerouted = { ...trip, doneStops: 1, revision: 1 };
    vi.mocked(fetchRoute).mockResolvedValue(route);
    vi.mocked(groupApi.updateGroupRoute).mockResolvedValue({
      ...useGroupStore.getState().group!,
      route: saved,
      activeTrip: rerouted,
    });
    await createGroupRoute([driver, { ...member("a"), id: "a:pickup" }]);
    const state = useGroupStore.getState();
    expect(state.group?.route).toEqual(saved);
    expect(state.group?.activeTrip).toEqual(rerouted);
    expect(state.isRouteUpToDate).toBe(true);
  });

  test("a failed route update leaves the route as it was", async () => {
    vi.mocked(fetchRoute).mockResolvedValue({
      geometry: "",
      distance: 1,
      duration: 1,
      checkpoints: [],
    });
    vi.mocked(groupApi.updateGroupRoute).mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await createGroupRoute([driver, { ...member("a"), id: "a:pickup" }]);
    expect(useGroupStore.getState().group?.route).toBeNull();
    expect(useGroupStore.getState().isRouteUpToDate).toBe(false);
  });
});

describe("leaving and changing the driver", () => {
  const [d, a] = [member("d"), member("a")];
  const group = {
    id: "G",
    joinCode: "JOIN-CODE",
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
    vi.mocked(groupApi.updateGroupRoute).mockImplementation(
      async (_, route) => ({
        ...group,
        route,
      }),
    );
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

describe("re-reading the group", () => {
  const d = member("d");
  const r = member("r");
  const group = (...members: User[]): Group => ({
    id: "G",
    joinCode: "JOIN-CODE",
    owner: d,
    driver: d,
    members,
    route: null,
  });
  // Each read answers with the next snapshot, after a member event arrived
  // during it when the snapshot is marked so
  const reads = (...snapshots: [Group, boolean][]) =>
    snapshots.forEach(([snapshot, eventDuring]) =>
      vi.mocked(groupApi.getUserGroup).mockImplementationOnce(async () => {
        if (eventDuring) {
          noteGroupEvent();
          addGroupMember(r);
        }
        return snapshot;
      }),
    );
  const members = () =>
    useGroupStore.getState().group?.members.map((m) => m.id);

  beforeEach(() => {
    vi.mocked(groupApi.getUserGroup).mockReset();
    useGroupStore.setState({ group: group(d), isRouteUpToDate: true });
  });

  test.each([
    ["resyncGroup", resyncGroup],
    ["getUserGroup", getUserGroup],
  ])("%s reads once when no event arrives", async (_, read) => {
    reads([group(d, r), false]);
    await read();
    expect(groupApi.getUserGroup).toHaveBeenCalledOnce();
    expect(members()).toEqual(["d", "r"]);
    expect(useGroupStore.getState().isRouteUpToDate).toBe(true);
  });

  test.each([
    ["resyncGroup", resyncGroup],
    ["getUserGroup", getUserGroup],
  ])(
    "%s reads again when an event arrives during the read",
    async (_, read) => {
      // The first snapshot was read before r joined
      reads([group(d), true], [group(d, r), false]);
      await read();
      expect(groupApi.getUserGroup).toHaveBeenCalledTimes(2);
      expect(members()).toEqual(["d", "r"]);
      // The joining put the route out of date
      expect(useGroupStore.getState()).toMatchObject({
        isRouteUpToDate: false,
        loadingGroup: false,
      });
    },
  );

  test("reads at most three times", async () => {
    reads([group(d), true], [group(d), true], [group(d, r), true]);
    await resyncGroup();
    expect(groupApi.getUserGroup).toHaveBeenCalledTimes(3);
    expect(members()).toEqual(["d", "r"]);
  });
});

// Perhaps the tab missed that the user is in a group already
test.each(["createGroup", "joinGroup"] as const)(
  "a failed %s re-reads the group",
  async (action) => {
    const d = member("d");
    const group = {
      id: "G",
      joinCode: "JOIN-CODE",
      owner: d,
      driver: null,
      members: [d],
      route: null,
    };
    useGroupStore.setState({ group: undefined });
    vi.mocked(groupApi[action]).mockRejectedValue(
      new Error("You are already in a group. Leave it first."),
    );
    vi.mocked(groupApi.getUserGroup).mockResolvedValue(group);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await useGroupStore.getState()[action]("G");
    await vi.waitFor(() =>
      expect(useGroupStore.getState().group).toEqual(group),
    );
  },
);

test("a resync takes the route as up to date", async () => {
  const driver = member("d");
  const group = {
    id: "G",
    joinCode: "JOIN-CODE",
    owner: driver,
    driver,
    members: [driver],
    route: null,
  };
  useGroupStore.setState({ isRouteUpToDate: false });
  vi.mocked(groupApi.getUserGroup).mockResolvedValue(group);
  await resyncGroup();
  expect(useGroupStore.getState().group).toEqual(group);
  expect(useGroupStore.getState().isRouteUpToDate).toBe(true);
});

describe("the owner's controls", () => {
  const [o, r, s2] = [member("o"), member("r"), member("s")];
  const group: Group = {
    id: "G",
    joinCode: "OLDC-ODE2",
    owner: o,
    driver: r,
    members: [o, r, s2],
    route: null,
  };
  beforeEach(() => useGroupStore.setState({ group, isRouteUpToDate: true }));

  test("a removed driver takes the route with them", async () => {
    vi.mocked(groupApi.removeMember).mockResolvedValue(group);
    await expect(useGroupStore.getState().removeMember("r")).resolves.toBe(
      true,
    );
    expect(groupApi.removeMember).toHaveBeenCalledWith("G", "r");
    expect(useGroupStore.getState()).toMatchObject({
      group: { members: [o, s2], driver: null, route: null },
      isRouteUpToDate: false,
    });
  });

  test("a failed removal says why and re-reads the group", async () => {
    vi.mocked(groupApi.removeMember).mockRejectedValue(
      new Error("That user is not in this group"),
    );
    vi.mocked(groupApi.getUserGroup).mockResolvedValue(group);
    await expect(useGroupStore.getState().removeMember("r")).resolves.toBe(
      false,
    );
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "That user is not in this group",
    );
    expect(groupApi.getUserGroup).toHaveBeenCalledOnce();
  });

  test("a new code replaces the one shown", async () => {
    vi.mocked(groupApi.newJoinCode).mockResolvedValue({
      ...group,
      joinCode: "NEWC-ODE2",
    });
    await expect(useGroupStore.getState().newJoinCode()).resolves.toBe(true);
    expect(useGroupStore.getState().group?.joinCode).toBe("NEWC-ODE2");

    vi.mocked(groupApi.newJoinCode).mockRejectedValue(
      new Error("Only the owner can change the code"),
    );
    await expect(useGroupStore.getState().newJoinCode()).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      "Only the owner can change the code",
    );
    expect(useGroupStore.getState().group?.joinCode).toBe("NEWC-ODE2");
  });
});
