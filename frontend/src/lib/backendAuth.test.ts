import { afterEach, expect, test, vi } from "vitest";
import { UNREACHABLE, postToBackend } from "./backendAuth";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const call = () =>
  postToBackend(
    "http://b/api/auth/signin",
    { body: "{}" },
    "Failed to sign in",
  );

test("an unreachable backend reads as such, not as fetch failed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("fetch failed")),
  );
  await expect(call()).rejects.toThrow(UNREACHABLE);
});

test("an error status shows the backend's message", async () => {
  const body = JSON.stringify({ error: "Invalid email or password" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status: 401 })),
  );
  await expect(call()).rejects.toThrow("Invalid email or password");
});

test("an error status without a JSON message shows the fallback", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("<html>", { status: 502 })),
  );
  await expect(call()).rejects.toThrow("Failed to sign in");
});

test("a success returns the body", async () => {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ id: 1, accessToken: "t" })),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(call()).resolves.toEqual({ id: 1, accessToken: "t" });
  expect(fetch).toHaveBeenCalledWith("http://b/api/auth/signin", {
    method: "POST",
    body: "{}",
  });
});
