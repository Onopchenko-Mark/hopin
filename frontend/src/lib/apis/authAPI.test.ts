import { expect, test, vi } from "vitest";
import { getAuthenticatedApi } from "./api";
import { authApi } from "./authAPI";

const post = vi.fn();
vi.mock("./api", () => ({
  getCachedSession: async () => ({ accessToken: "token" }),
  getAuthenticatedApi: vi.fn(async () => ({ post })),
}));

test("signOut resolves when the backend cannot be reached", async () => {
  post.mockRejectedValue(new Error("Network Error"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await expect(authApi.signOut()).resolves.toBeTruthy();
  expect(getAuthenticatedApi).toHaveBeenCalled();
  // No body, and a backend that never answers is given up on rather than
  // holding the sign-out
  expect(post).toHaveBeenCalledWith(
    "/auth/signout",
    undefined,
    expect.objectContaining({ timeout: expect.any(Number) }),
  );
});
