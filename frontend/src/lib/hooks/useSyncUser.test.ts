// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { authApi } from "@/lib/apis/authAPI";
import { userApi } from "@/lib/apis/userAPI";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { Group } from "@/types/user";
import { useSyncUser } from "./useSyncUser";
import useLocation from "./useLocation";

const here = { latitude: 43.66, longitude: -79.39 };
vi.mock("./useLocation", () => ({
  default: vi.fn(() => here),
  forgetStoredLocation: vi.fn(),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { accessToken: "t" }, status: "authenticated" }),
  signOut: vi.fn(),
}));
vi.mock("@/lib/apis/authAPI", () => ({
  authApi: { getCurrentUser: vi.fn() },
}));
vi.mock("@/lib/apis/userAPI", () => ({
  userApi: { updateLocation: vi.fn() },
}));
vi.mock("@/stores/GroupStore", async (original) => ({
  ...(await original()),
  getUserGroup: vi.fn(),
}));

const group = { id: "G", members: [] } as unknown as Group;

beforeEach(() => {
  vi.clearAllMocks();
  useUserStore.setState({ user: null });
  useGroupStore.setState({ group: undefined });
  vi.mocked(authApi.getCurrentUser).mockResolvedValue({ id: "me", name: "Me" });
});

test("the position goes to the server only in a group, again on joining", async () => {
  renderHook(() => useSyncUser());
  await waitFor(() =>
    expect(useUserStore.getState().user?.location).toBe(here),
  );
  expect(userApi.updateLocation).not.toHaveBeenCalled();

  act(() => useGroupStore.setState({ group }));
  expect(userApi.updateLocation).toHaveBeenCalledExactlyOnceWith(here);

  // Leaving sends nothing: the server has just forgotten the position
  act(() => useGroupStore.setState({ group: undefined }));
  act(() => useGroupStore.setState({ group: { ...group, id: "H" } }));
  expect(userApi.updateLocation).toHaveBeenCalledTimes(2);
});

test("a demo visitor's position is the demo's: the browser is not asked and nothing is sent", async () => {
  vi.mocked(authApi.getCurrentUser).mockResolvedValue({
    id: "me",
    name: "Visitor",
    demoExpiresAt: "2026-12-02T12:00:00.000Z",
  });
  const seeded = { latitude: 43.6555, longitude: -79.4598 };
  renderHook(() => useSyncUser());
  await waitFor(() => expect(useUserStore.getState().user?.id).toBe("me"));
  act(() =>
    useGroupStore.setState({
      group: { ...group, members: [{ id: "me", location: seeded }] },
    } as never),
  );

  expect(useUserStore.getState().user?.location).toEqual(seeded);
  expect(vi.mocked(useLocation).mock.calls.every(([on]) => on === false)).toBe(
    true,
  );
  expect(userApi.updateLocation).not.toHaveBeenCalled();
});
