import { beforeEach, expect, test, vi } from "vitest";
import { endSession } from "@/lib/apis/api";
import { authApi } from "@/lib/apis/authAPI";
import { SocketEvents } from "@/lib/socketEvents";
import { useSocketStore } from "./SocketStore";

// The socket's handlers, called as the server would
const handlers: Record<string, (arg?: unknown) => void> = {};
vi.mock("socket.io-client", () => ({
  io: () => ({
    on: (event: string, fn: (arg?: unknown) => void) => (handlers[event] = fn),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }),
}));
vi.mock("next-auth/react", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/initSocketHandlers", () => ({ initSocketHandlers: vi.fn() }));
vi.mock("@/lib/apis/api", () => ({ endSession: vi.fn() }));
vi.mock("@/lib/apis/authAPI", () => ({
  authApi: { getCurrentUser: vi.fn(() => Promise.resolve()) },
}));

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
