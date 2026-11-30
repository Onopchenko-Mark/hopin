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
vi.mock("@/lib/apis/userAPI", () => ({ userApi: { deleteUser: vi.fn() } }));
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
