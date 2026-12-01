import { beforeEach, describe, expect, test, vi } from "vitest";
import type { User } from "@/types/user";
import type { ActiveTrip } from "@/types/trip";
import toast from "react-hot-toast";
import { groupApi } from "@/lib/apis/groupAPI";
import {
  confirmTripCancel,
  createGroupRoute,
  endActiveTrip,
  setActiveTrip,
  updateGroupMember,
  useGroupStore,
} from "./GroupStore";

// The map and the API are not part of these tests
vi.mock("./MapStore", () => ({ clearRoute: vi.fn() }));
vi.mock("@/lib/apis/groupAPI", () => ({ groupApi: {} }));
vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));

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

  test("stopping driving or leaving asks first only during a trip", () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("window", { confirm });
    expect(confirmTripCancel()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();

    setActiveTrip(trip("T1"));
    expect(confirmTripCancel()).toBe(false);
    confirm.mockReturnValue(true);
    expect(confirmTripCancel()).toBe(true);
    vi.unstubAllGlobals();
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
    expect(toast.error).toHaveBeenCalledWith(
      "Failed to create group route. Please try again.",
    );
  });
});
