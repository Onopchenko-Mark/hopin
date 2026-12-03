import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getSession } from "next-auth/react";
import { endSession, getCachedSession } from "@/lib/apis/api";
import { authApi } from "@/lib/apis/authAPI";
import { SocketEvents } from "@/lib/socketEvents";
import { ApiError } from "@/utils/apiUtils";
import { useSocketStore } from "./SocketStore";

// The latest socket's handlers, called as the server would, and the options
// it was opened with
const handlers: Record<string, (arg?: unknown) => void> = {};
let options: { auth: (cb: (data: object) => void) => void };
vi.mock("socket.io-client", () => ({
  io: (_: string, opts: typeof options) => {
    options = opts;
    return {
      on: (event: string, fn: (arg?: unknown) => void) =>
        (handlers[event] = fn),
      connect: vi.fn(),
      disconnect: vi.fn(),
      active: false,
      connected: false,
    };
  },
}));
vi.mock("next-auth/react", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/initSocketHandlers", () => ({ initSocketHandlers: vi.fn() }));
vi.mock("@/lib/apis/api", () => ({
  endSession: vi.fn(),
  getCachedSession: vi.fn(),
}));
vi.mock("@/lib/apis/authAPI", () => ({
  authApi: { getCurrentUser: vi.fn(() => Promise.resolve()) },
}));

const socket = () =>
  useSocketStore.getState().socket as unknown as {
    connect: ReturnType<typeof vi.fn>;
    active: boolean;
  };

beforeEach(() => {
  vi.clearAllMocks();
  useSocketStore.getState().connectSocket();
});

test("a sign-out in another tab follows it to the sign-in page", () => {
  handlers[SocketEvents.SIGNED_OUT]();
  handlers.disconnect("io server disconnect");
  expect(endSession).toHaveBeenCalledExactlyOnceWith("/");
  expect(authApi.getCurrentUser).not.toHaveBeenCalled();
});

// Its 401 signs out to the expired page
test("any other server disconnect checks whether the token ended", () => {
  handlers.disconnect("io server disconnect");
  expect(authApi.getCurrentUser).toHaveBeenCalledOnce();
  expect(endSession).not.toHaveBeenCalled();
});

test("closing the socket here checks nothing", () => {
  handlers.disconnect("io client disconnect");
  expect(authApi.getCurrentUser).not.toHaveBeenCalled();
  expect(endSession).not.toHaveBeenCalled();
});

describe("a refused handshake", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // The first connect() is the one connectSocket makes
  const refuse = () =>
    handlers.connect_error(new Error("Authentication error"));
  const retriesAfter = async (ms: number) => {
    const before = socket().connect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(socket().connect).toHaveBeenCalledTimes(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket().connect).toHaveBeenCalledTimes(before + 1);
  };

  test("is retried with a doubling delay up to a cap", async () => {
    for (const ms of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      refuse();
      await retriesAfter(ms);
    }
  });

  test("is retried after any failure to check the token but a 401", async () => {
    vi.mocked(authApi.getCurrentUser).mockRejectedValueOnce(
      new ApiError("Network error"),
    );
    refuse();
    await retriesAfter(1000);

    vi.mocked(authApi.getCurrentUser).mockRejectedValueOnce(
      new ApiError("Expired", 401),
    );
    refuse();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket().connect).toHaveBeenCalledTimes(2);
  });

  test("is left to socket.io when it retries by itself", async () => {
    socket().active = true;
    refuse();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(authApi.getCurrentUser).not.toHaveBeenCalled();
    expect(socket().connect).toHaveBeenCalledOnce();
  });

  test("backs off from the start again after a connect", async () => {
    refuse();
    await retriesAfter(1000);
    refuse();
    await retriesAfter(2000);
    handlers.connect();
    refuse();
    await retriesAfter(1000);
  });

  test("is not retried once the socket is closed or replaced", async () => {
    refuse();
    await vi.advanceTimersByTimeAsync(0);
    const old = socket();
    useSocketStore.getState().disconnectSocket();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(old.connect).toHaveBeenCalledOnce();

    useSocketStore.getState().connectSocket();
    const replaced = socket();
    refuse();
    await vi.advanceTimersByTimeAsync(0);
    useSocketStore.getState().connectSocket();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(replaced.connect).toHaveBeenCalledOnce();
  });
});

describe("the handshake's token", () => {
  const token = () =>
    new Promise((resolve) => options.auth((data) => resolve(data)));

  test("is the live session's", async () => {
    vi.mocked(getSession).mockResolvedValue({ accessToken: "live" } as never);
    expect(await token()).toEqual({ token: "live" });
  });

  test("is the page's session's when the live one cannot be read", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    vi.mocked(getCachedSession).mockResolvedValue({
      accessToken: "cached",
    } as never);
    expect(await token()).toEqual({ token: "cached" });
  });
});
