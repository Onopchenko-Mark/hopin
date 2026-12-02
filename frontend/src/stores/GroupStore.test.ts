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
  groupApi: { updateGroupRoute: vi.fn() },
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

  test("does nothing without a group", () => {
    useGroupStore.setState({ group: undefined });
    setActiveTrip(trip("T1"));
    endActiveTrip("T1");
    expect(useGroupStore.getState().group).toBeUndefined();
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
