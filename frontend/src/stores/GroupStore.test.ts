import { beforeEach, describe, expect, test, vi } from "vitest";
import type { User } from "@/types/user";
import { updateGroupMember, useGroupStore } from "./GroupStore";

// The map and the API are not part of these tests
vi.mock("./MapStore", () => ({ clearRoute: vi.fn() }));
vi.mock("@/lib/apis/groupAPI", () => ({ groupApi: {} }));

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
        capacity: 12,
        canUpgrade: false,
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
