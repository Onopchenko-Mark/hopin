// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { signOut as nextAuthSignOut } from "next-auth/react";
import { authApi } from "@/lib/apis/authAPI";
import { userApi } from "@/lib/apis/userAPI";
import { useSocketStore } from "./SocketStore";
import { useUserStore } from "./UserStore";

vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/apis/authAPI", () => ({ authApi: { signOut: vi.fn() } }));
vi.mock("@/lib/apis/userAPI", () => ({
  userApi: { deleteUser: vi.fn(), updateProfile: vi.fn() },
}));
vi.mock("./SocketStore", () => {
  const state = { disconnectSocket: vi.fn(), connectSocket: vi.fn() };
  return { useSocketStore: { getState: () => state } };
});

const socket = useSocketStore.getState();
const calledBefore = (first: unknown, second: unknown) =>
  expect(
    vi.mocked(first as () => void).mock.invocationCallOrder[0],
  ).toBeLessThan(vi.mocked(second as () => void).mock.invocationCallOrder[0]);

// The server closes the socket of a token it revokes. If that reached the
// client first, it would look like an expired session and sign out again.
describe("ending the session", () => {
  beforeEach(() => vi.clearAllMocks());

  test("signOut closes the socket before revoking the token", async () => {
    await useUserStore.getState().signOut();
    calledBefore(socket.disconnectSocket, authApi.signOut);
    expect(nextAuthSignOut).toHaveBeenCalledWith({ callbackUrl: "/" });
  });

  test("signOut forgets the position the browser kept", async () => {
    localStorage.setItem("location", '{"latitude":43.66,"longitude":-79.39}');
    await useUserStore.getState().signOut();
    expect(localStorage.getItem("location")).toBeNull();
  });

  test("signOut still ends the session when the backend fails", async () => {
    vi.mocked(authApi.signOut).mockRejectedValue(new Error("Network Error"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await useUserStore.getState().signOut();
    expect(nextAuthSignOut).toHaveBeenCalledWith({ callbackUrl: "/" });
  });

  test("deleteAccount closes the socket, then ends the session", async () => {
    await useUserStore.getState().deleteAccount();
    calledBefore(socket.disconnectSocket, userApi.deleteUser);
    // The deleted account's token is already revoked
    expect(authApi.signOut).not.toHaveBeenCalled();
    expect(nextAuthSignOut).toHaveBeenCalledWith({ callbackUrl: "/" });
  });

  test("a failed deletion reconnects and stays signed in", async () => {
    vi.mocked(userApi.deleteUser).mockRejectedValue(new Error("500"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(useUserStore.getState().deleteAccount()).rejects.toThrow();
    expect(socket.connectSocket).toHaveBeenCalled();
    expect(nextAuthSignOut).not.toHaveBeenCalled();
  });
});

// Outside a group the server keeps no position, so its copy of the user has
// none; the page's own must survive
test("a user from the server keeps the page's position", async () => {
  const here = { latitude: 43.66, longitude: -79.39 };
  const me = { id: "me", name: "Me", color: "#123456" };
  useUserStore.setState({ user: { ...me, location: here } });
  vi.mocked(userApi.updateProfile).mockResolvedValue({
    ...me,
    name: "New",
    location: null,
  });
  await useUserStore.getState().updateProfile(new FormData());
  expect(useUserStore.getState().user).toMatchObject({
    name: "New",
    location: here,
  });
});
