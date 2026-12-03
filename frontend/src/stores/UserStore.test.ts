// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { signOut as nextAuthSignOut } from "next-auth/react";
import toast from "react-hot-toast";
import { ApiError } from "@/utils/apiUtils";
import { authApi } from "@/lib/apis/authAPI";
import { userApi } from "@/lib/apis/userAPI";
import { expireSession, releaseSignOut } from "@/lib/apis/api";
import { useSocketStore } from "./SocketStore";
import { useUserStore } from "./UserStore";

vi.mock("next-auth/react", () => ({
  signOut: vi.fn(),
  getSession: vi.fn(async () => null),
}));
vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/apis/authAPI", () => ({
  authApi: { signOut: vi.fn(), getCurrentUser: vi.fn() },
}));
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
  beforeEach(() => {
    vi.clearAllMocks();
    // Each sign-out ends in a page load, which resets these
    releaseSignOut();
    useUserStore.setState({ signingOut: false });
  });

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

  // The second request would carry the token the first one revoked, and its
  // 401 would race this sign-out to "/?expired=1"
  test("a second signOut while one runs does nothing", async () => {
    let revoked!: (value: { message: string }) => void;
    vi.mocked(authApi.signOut).mockReturnValue(
      new Promise((resolve) => (revoked = resolve)),
    );
    const first = useUserStore.getState().signOut("/signup");
    await useUserStore.getState().signOut();
    expect(useUserStore.getState().signingOut).toBe(true);
    expireSession();
    revoked({ message: "ok" });
    await first;
    expect(authApi.signOut).toHaveBeenCalledTimes(1);
    expect(nextAuthSignOut).toHaveBeenCalledExactlyOnceWith({
      callbackUrl: "/signup",
    });
  });

  test("a sign-out that did not navigate can be tried again", async () => {
    vi.mocked(nextAuthSignOut).mockRejectedValueOnce(new Error("offline"));
    await expect(useUserStore.getState().signOut()).rejects.toThrow();
    expect(useUserStore.getState().signingOut).toBe(false);
    await useUserStore.getState().signOut();
    expect(authApi.signOut).toHaveBeenCalledTimes(2);
    expect(nextAuthSignOut).toHaveBeenCalledTimes(2);
  });

  test("deleteAccount closes the socket, then ends the session", async () => {
    await useUserStore.getState().deleteAccount();
    calledBefore(socket.disconnectSocket, userApi.deleteUser);
    // The deleted account's token is already revoked
    expect(authApi.signOut).not.toHaveBeenCalled();
    // A request that 401s now does not send the user to "/?expired=1"
    expireSession();
    await Promise.resolve();
    expect(nextAuthSignOut).toHaveBeenCalledExactlyOnceWith({
      callbackUrl: "/",
    });
  });

  test("a failed deletion reconnects and stays signed in", async () => {
    vi.mocked(userApi.deleteUser).mockRejectedValue(new Error("500"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(useUserStore.getState().deleteAccount()).rejects.toThrow();
    expect(socket.connectSocket).toHaveBeenCalled();
    expect(nextAuthSignOut).not.toHaveBeenCalled();
    // An ended session is still noticed
    expireSession();
    await vi.waitFor(() =>
      expect(nextAuthSignOut).toHaveBeenCalledExactlyOnceWith({
        callbackUrl: "/?expired=1",
      }),
    );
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

// It may be another device's, which a request to send the position again
// would then publish after that device signed out
test("a position from the server is not taken as the page's own", async () => {
  const me = { id: "me", name: "Me", color: "#123456" };
  useUserStore.setState({ user: me });
  vi.mocked(userApi.updateProfile).mockResolvedValue({
    ...me,
    location: { latitude: 43.66, longitude: -79.39 },
  });
  await useUserStore.getState().updateProfile(new FormData());
  expect(useUserStore.getState().user?.location).toBeNull();
});

// Only the token decides whether the session ended
describe("loading the user", () => {
  const me = { id: "me", name: "Me", color: "#123456" };
  beforeEach(() => {
    vi.clearAllMocks();
    releaseSignOut();
    useUserStore.setState({
      user: null,
      loadingUser: true,
      userLoadFailed: false,
      signingOut: false,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  test.each([undefined, 429, 500, 502, 503])(
    "an outage (%s) keeps the session and offers a retry",
    async (status) => {
      vi.mocked(authApi.getCurrentUser).mockRejectedValue(
        new ApiError("x", status),
      );
      await useUserStore.getState().refreshUser();
      expect(useUserStore.getState()).toMatchObject({
        user: null,
        loadingUser: false,
        userLoadFailed: true,
      });
      expect(nextAuthSignOut).not.toHaveBeenCalled();
      expect(authApi.signOut).not.toHaveBeenCalled();

      vi.mocked(authApi.getCurrentUser).mockResolvedValue(me);
      await useUserStore.getState().refreshUser();
      expect(useUserStore.getState()).toMatchObject({
        user: me,
        userLoadFailed: false,
      });
    },
  );

  test("an outage keeps a loaded user", async () => {
    useUserStore.setState({ user: me, loadingUser: false });
    vi.mocked(authApi.getCurrentUser).mockRejectedValue(new ApiError("x"));
    await useUserStore.getState().refreshUser();
    expect(useUserStore.getState()).toMatchObject({
      user: me,
      userLoadFailed: false,
    });
    expect(nextAuthSignOut).not.toHaveBeenCalled();
  });

  // The API client signs out to the expired page itself
  test("a rejected token is left to the API client", async () => {
    vi.mocked(authApi.getCurrentUser).mockRejectedValue(new ApiError("x", 401));
    await useUserStore.getState().refreshUser();
    expect(nextAuthSignOut).not.toHaveBeenCalled();
    expect(authApi.signOut).not.toHaveBeenCalled();
  });

  test("a deleted account signs out through the backend", async () => {
    vi.mocked(authApi.getCurrentUser).mockRejectedValue(
      new ApiError("User not found", 404),
    );
    await useUserStore.getState().refreshUser();
    calledBefore(authApi.signOut, nextAuthSignOut);
    expect(nextAuthSignOut).toHaveBeenCalledExactlyOnceWith({
      callbackUrl: "/",
    });
  });
});

describe("a failed profile save", () => {
  const fail = async (error: unknown) => {
    vi.mocked(userApi.updateProfile).mockRejectedValue(error);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      useUserStore.getState().updateProfile(new FormData()),
    ).rejects.toBe(error);
    return vi.mocked(toast.error).mock.lastCall?.[0];
  };

  test.each([
    ["File too large", 413],
    ["Too many failed attempts. Try again later.", 429],
  ])("shows the server's reason %j", async (message, status) => {
    expect(await fail(new ApiError(message, status))).toBe(message);
  });

  test.each([new Error(""), "x"])(
    "falls back to a generic message",
    async (e) => {
      expect(await fail(e)).toBe("Failed to update profile. Please try again.");
    },
  );
});
