import { afterEach, describe, expect, test, vi } from "vitest";
import type { Locatable } from "@/types/location";
import { fetchRoute } from "./directionsAPI";

const at = (id: string, longitude?: number): Locatable => ({
  id,
  name: id,
  color: "#000000",
  ...(longitude != null && { location: { latitude: 43.6, longitude } }),
});

const coordinatesOf = (url: string) =>
  new URL(url).pathname.split("/").pop()!.split(";");

// Answers like the Directions API, with legs of 1000, 2000, ... meters
// between the coordinates, and returns the coordinates it was asked for
const mockDirections = () => {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url) =>
    Response.json({
      routes: [
        {
          geometry: "_ibE_ibE",
          distance: 1,
          duration: 2,
          legs: coordinatesOf(url)
            .slice(1)
            .map((_, i) => ({ distance: 1000 * (i + 1), duration: 60 })),
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return () => coordinatesOf(fetchMock.mock.calls[0][0]);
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
    // One leg to each checkpoint
    expect(route.legs).toEqual([1000, 2000]);
  });

  test("keeps the first stop when the driver has no location", async () => {
    const coords = mockDirections();
    const route = await fetchRoute([at("d"), at("a", -79.2), at("b", -79.3)]);
    expect(coords()).toEqual(["-79.2,43.6", "-79.3,43.6"]);
    expect(route.checkpoints.map((c) => c.id)).toEqual(["a", "b"]);
    // The route starts at the first checkpoint: one leg fewer
    expect(route.legs).toEqual([1000]);
  });

  test("skips stops without a location", async () => {
    const coords = mockDirections();
    const route = await fetchRoute([at("d", -79.1), at("a"), at("b", -79.3)]);
    expect(coords()).toEqual(["-79.1,43.6", "-79.3,43.6"]);
    expect(route.checkpoints.map((c) => c.id)).toEqual(["b"]);
  });

  test("refuses fewer than two places with a location", async () => {
    mockDirections();
    await expect(fetchRoute([at("d", -79.1), at("a")])).rejects.toThrow();
    await expect(fetchRoute([at("d"), at("a", -79.2)])).rejects.toThrow();
    await expect(fetchRoute([at("d"), at("a")])).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
