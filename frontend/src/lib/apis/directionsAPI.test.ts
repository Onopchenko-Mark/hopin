import { afterEach, describe, expect, test, vi } from "vitest";
import type { Locatable } from "@/types/location";
import { fetchRoute } from "./directionsAPI";

const at = (id: string, longitude?: number): Locatable => ({
  id,
  name: id,
  color: "#000000",
  ...(longitude != null && { location: { latitude: 43.6, longitude } }),
});

// Answers like the Directions API and returns the coordinates it was asked for
const mockDirections = () => {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () =>
    Response.json({
      routes: [{ geometry: "_ibE_ibE", distance: 1, duration: 2 }],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return () =>
    new URL(fetchMock.mock.calls[0][0]).pathname.split("/").pop()!.split(";");
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchRoute", () => {
  test("routes from the start through every stop", async () => {
    const coords = mockDirections();
    const route = await fetchRoute([
      at("d", -79.1),
      at("a", -79.2),
      at("b", -79.3),
    ]);
    expect(coords()).toEqual(["-79.1,43.6", "-79.2,43.6", "-79.3,43.6"]);
    expect(route.checkpoints.map((c) => c.id)).toEqual(["a", "b"]);
  });

  test("keeps the first stop when the driver has no location", async () => {
    const coords = mockDirections();
    const route = await fetchRoute([at("d"), at("a", -79.2), at("b", -79.3)]);
    expect(coords()).toEqual(["-79.2,43.6", "-79.3,43.6"]);
    expect(route.checkpoints.map((c) => c.id)).toEqual(["a", "b"]);
  });

  test("skips stops without a location", async () => {
    const coords = mockDirections();
    const route = await fetchRoute([at("d", -79.1), at("a"), at("b", -79.3)]);
    expect(coords()).toEqual(["-79.1,43.6", "-79.3,43.6"]);
    expect(route.checkpoints.map((c) => c.id)).toEqual(["b"]);
  });
});
