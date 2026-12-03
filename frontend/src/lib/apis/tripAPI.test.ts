import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "@/utils/apiUtils";
import { getAuthenticatedApi } from "./api";
import { tripApi } from "./tripAPI";

// An authenticated axios instance whose every call answers { ok: true }
const api = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  patch: vi.fn(),
};
vi.mock("./api", () => ({ getAuthenticatedApi: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(api)) {
    fn.mockResolvedValue({ data: { ok: true } });
  }
  vi.mocked(getAuthenticatedApi).mockResolvedValue(api as never);
});

const body = {
  gasPrice: 1.559,
  fuelEfficiency: 7.8,
  extras: [{ label: "Toll", amountCents: 450 }],
  removeParticipantIds: ["p2"],
  overrideTotalCents: null,
};

describe("tripApi", () => {
  test("calls each endpoint and resolves to the response's data", async () => {
    await expect(tripApi.start("G")).resolves.toEqual({ ok: true });
    expect(api.post).toHaveBeenLastCalledWith("/groups/G/trip", undefined);

    const change = { from: 1, doneStops: 2, stopId: "a:dropoff" };
    await tripApi.progress("G", change);
    expect(api.put).toHaveBeenLastCalledWith("/groups/G/trip/progress", change);

    await tripApi.cancel("G");
    expect(api.delete).toHaveBeenLastCalledWith("/groups/G/trip");

    await tripApi.preview("G", body);
    expect(api.post).toHaveBeenLastCalledWith("/groups/G/trip/preview", body);

    await tripApi.finish("G", body);
    expect(api.post).toHaveBeenLastCalledWith("/groups/G/trip/finish", body);

    await tripApi.defaults();
    expect(api.get).toHaveBeenLastCalledWith("/trips/defaults");

    await tripApi.get("T");
    expect(api.get).toHaveBeenLastCalledWith("/trips/T");

    await tripApi.updateShare("T", "p1", "marked_paid");
    expect(api.patch).toHaveBeenLastCalledWith("/trips/T/shares/p1", {
      status: "marked_paid",
    });
  });

  test("lists the first page, or the one after a cursor", async () => {
    await tripApi.list();
    expect(api.get).toHaveBeenLastCalledWith("/trips");
    await tripApi.list(null);
    expect(api.get).toHaveBeenLastCalledWith("/trips");
    await tripApi.list("a/b");
    expect(api.get).toHaveBeenLastCalledWith("/trips?cursor=a%2Fb");
  });

  test("rethrows the API's error message with its status", async () => {
    api.post.mockRejectedValue(
      new AxiosError("Conflict", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 409,
        data: { error: "A trip is already in progress" },
        statusText: "Conflict",
        headers: {},
        config: { headers: new AxiosHeaders() },
      }),
    );
    const error = await tripApi.start("G").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      message: "A trip is already in progress",
      status: 409,
    });
  });
});
