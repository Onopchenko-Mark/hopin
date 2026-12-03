import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import type { Session } from "next-auth";
import { signOut } from "next-auth/react";
import { beforeEach, expect, test, vi } from "vitest";
import {
  claimSignOut,
  endSession,
  expireSession,
  getAuthenticatedApi,
  releaseSignOut,
  reloadEndedSession,
  setCachedSession,
} from "./api";

vi.mock("next-auth/react", () => ({ signOut: vi.fn(), getSession: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  releaseSignOut();
  setCachedSession({ accessToken: "t" } as Session);
});

// Every request answers 401
const rejectedApi = async () => {
  const api = await getAuthenticatedApi();
  api.defaults.adapter = (config: InternalAxiosRequestConfig) =>
    Promise.reject(
      new AxiosError("401", "ERR_BAD_REQUEST", config, null, {
        status: 401,
        statusText: "",
        data: {},
        headers: {},
        config,
      }),
    );
  return api;
};

test("an ended session signs out once, to the expired page", async () => {
  const api = await rejectedApi();
  await expect(api.get("/auth/me")).rejects.toBeTruthy();
  await expect(api.get("/auth/me")).rejects.toBeTruthy();
  await vi.waitFor(() => expect(signOut).toHaveBeenCalled());
  expect(signOut).toHaveBeenCalledExactlyOnceWith({
    callbackUrl: "/?expired=1",
  });
});

test("a 401 during a sign-out does not start a second one", async () => {
  expect(claimSignOut()).toBe(true);
  expect(claimSignOut()).toBe(false);
  const api = await rejectedApi();
  await expect(api.post("/auth/signout")).rejects.toBeTruthy();
  expireSession();
  expect(signOut).not.toHaveBeenCalled();
});

// Another tab signed out on purpose: whichever ending comes first wins
test("a sign-out elsewhere is not then turned into an expired session", () => {
  endSession("/");
  expireSession();
  expect(signOut).toHaveBeenCalledExactlyOnceWith({ callbackUrl: "/" });
});

test("an ended demo signs out to the demo-ended page", async () => {
  const demo = `h.${Buffer.from('{"demo":true}').toString("base64url")}.s`;
  setCachedSession({ accessToken: demo } as Session);
  expireSession();
  await vi.waitFor(() =>
    expect(signOut).toHaveBeenCalledExactlyOnceWith({
      callbackUrl: "/?expired=demo",
    }),
  );
});

// The reload would abort the sign-out's own navigation
test("an ended session reloads once, and not during a sign-out", () => {
  const reload = vi.fn();
  vi.stubGlobal("window", { location: { reload } });
  reloadEndedSession();
  reloadEndedSession();
  expect(reload).toHaveBeenCalledOnce();
  releaseSignOut();
  endSession("/");
  reloadEndedSession();
  expect(reload).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});
