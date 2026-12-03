// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { authApi } from "@/lib/apis/authAPI";
import { userApi } from "@/lib/apis/userAPI";
import { reloadEndedSession } from "@/lib/apis/api";
import { signOut } from "next-auth/react";
import toast from "react-hot-toast";
import { ApiError } from "@/utils/apiUtils";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { Group } from "@/types/user";
import { useSyncUser } from "./useSyncUser";
import useLocation from "./useLocation";

const here = { latitude: 43.66, longitude: -79.39 };
vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("./useLocation", () => ({
  default: vi.fn(() => ({ location: here, error: null })),
  forgetStoredLocation: vi.fn(),
}));
const signedIn = { data: { accessToken: "t" }, status: "authenticated" };
const auth = vi.hoisted(() => ({
  session: {} as { data: unknown; status: string },
}));
vi.mock("next-auth/react", () => ({
  useSession: () => auth.session,
  signOut: vi.fn(),
}));
vi.mock("@/lib/apis/api", async (original) => ({
  ...(await original()),
  reloadEndedSession: vi.fn(),
}));
vi.mock("@/lib/apis/authAPI", () => ({
  authApi: { getCurrentUser: vi.fn(), signOut: vi.fn() },
}));
vi.mock("@/lib/apis/userAPI", () => ({
  userApi: { updateLocation: vi.fn() },
}));
vi.mock("@/stores/GroupStore", async (original) => ({
  ...(await original()),
  getUserGroup: vi.fn(),
}));

const group = { id: "G", members: [] } as unknown as Group;

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  auth.session = signedIn;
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

// Signed out in another tab: the page must not stay up with every request
// failing
test("a session that ends under a loaded user reloads the page", async () => {
  const { rerender } = renderHook(() => useSyncUser());
  await waitFor(() => expect(useUserStore.getState().user?.id).toBe("me"));
  auth.session = { data: null, status: "unauthenticated" };
  rerender();
  expect(reloadEndedSession).toHaveBeenCalledOnce();
  // Clearing it would flash the signed-out screen
  expect(useUserStore.getState().user).not.toBeNull();
  expect(authApi.getCurrentUser).toHaveBeenCalledOnce();
});

test("no session on the first load only ends the loading", () => {
  auth.session = { data: null, status: "unauthenticated" };
  useUserStore.setState({ loadingUser: true });
  renderHook(() => useSyncUser());
  expect(useUserStore.getState().loadingUser).toBe(false);
  expect(reloadEndedSession).not.toHaveBeenCalled();
});

// A backend restarting during a deploy must not end a valid session
test("an unreachable server keeps the session", async () => {
  vi.mocked(authApi.getCurrentUser).mockRejectedValue(
    new ApiError("Network error"),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  renderHook(() => useSyncUser());
  await waitFor(() =>
    expect(useUserStore.getState().userLoadFailed).toBe(true),
  );
  expect(signOut).not.toHaveBeenCalled();
});

test.each([
  [401, 0],
  [429, 0],
  [500, 1],
])("a position update failing with %i toasts %i times", async (status, n) => {
  vi.mocked(userApi.updateLocation).mockRejectedValue(
    new ApiError("Failed", status),
  );
  renderHook(() => useSyncUser());
  await waitFor(() => expect(useUserStore.getState().user?.id).toBe("me"));
  act(() => useGroupStore.setState({ group }));
  await waitFor(() => expect(userApi.updateLocation).toHaveBeenCalled());
  await act(async () => {});
  expect(toast.error).toHaveBeenCalledTimes(n);
});

test("a blocked location is told once, and only in a group", async () => {
  vi.mocked(useLocation).mockReturnValue({ location: null, error: "denied" });
  renderHook(() => useSyncUser());
  await waitFor(() => expect(useUserStore.getState().user?.id).toBe("me"));
  expect(toast.error).not.toHaveBeenCalled();

  act(() => useGroupStore.setState({ group }));
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/^Location is blocked/),
    expect.objectContaining({ id: "location-off" }),
  );
  expect(userApi.updateLocation).not.toHaveBeenCalled();
});
