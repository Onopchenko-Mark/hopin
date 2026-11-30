import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { expect, test } from "vitest";
import { ApiError, handleApiError } from "./apiUtils";

const failed = (status: number, data?: unknown) =>
  new AxiosError("Request failed", "ERR_BAD_RESPONSE", undefined, {}, {
    status,
    data,
    statusText: "",
    headers: {},
    config: { headers: new AxiosHeaders() },
  } as AxiosResponse);

const thrown = (error: AxiosError) => {
  try {
    handleApiError(error);
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("handleApiError returned");
};

test("the API's own message is shown, with the status", () => {
  const err = thrown(failed(409, { error: "You are already in a group" }));
  expect(err).toBeInstanceOf(ApiError);
  expect(err.message).toBe("You are already in a group");
  expect(err.status).toBe(409);
});

test.each([
  [401, undefined, "Authentication required. Please sign in again."],
  [429, { error: "" }, "Too many attempts. Please try again later."],
  [
    404,
    "<html>Not Found</html>",
    "Resource not found. Please refresh and try again.",
  ],
  [500, { error: { nested: true } }, "Request failed with status 500"],
])("a %i without a usable message gets a fallback", (status, data, message) => {
  const err = thrown(failed(status, data));
  expect(err.message).toBe(message);
  expect(err.status).toBe(status);
});

test("no response means a network error", () => {
  const err = thrown(
    new AxiosError("Network Error", "ERR_NETWORK", undefined, {}),
  );
  expect(err.message).toMatch(/^Network error/);
  expect(err.status).toBeUndefined();
});

test("a request that was never sent says why", () => {
  const err = thrown(new AxiosError("Invalid URL"));
  expect(err.message).toBe("Request error: Invalid URL");
});
