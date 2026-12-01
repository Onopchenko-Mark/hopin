import { afterEach, describe, expect, test, vi } from "vitest";
import { fetchMapboxPlaces } from "./placesAPI";

const place = (id: string) => ({
  id,
  place_name: id,
  text: id,
  center: [0, 0],
});

// Answers the bounded search with `local` and the unbounded one with
// `wider`, or with a server error when either is null
const mockPlaces = (local: string[] | null, wider: string[] | null) => {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url) => {
    const ids = new URL(url).searchParams.has("bbox") ? local : wider;
    return ids
      ? Response.json({ features: ids.map(place) })
      : new Response(null, { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return () => fetchMock.mock.calls.map(([url]) => new URL(url).searchParams);
};

const toronto = { latitude: 43.65, longitude: -79.38 };
const ids = (r: { features: { id: string }[] }) => r.features.map((f) => f.id);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchMapboxPlaces", () => {
  test("searches the area around the user first", async () => {
    const params = mockPlaces(["a", "b", "c", "d", "e"], ["x"]);
    const result = await fetchMapboxPlaces("cafe", toronto);

    expect(ids(result)).toEqual(["a", "b", "c", "d", "e"]);
    expect(params()).toHaveLength(1);
    expect(params()[0].get("proximity")).toBe("-79.38,43.65");
    const [minLon, minLat, maxLon, maxLat] = params()[0]
      .get("bbox")!
      .split(",")
      .map(Number);
    expect(minLon).toBeLessThan(-79.38);
    expect(maxLon).toBeGreaterThan(-79.38);
    expect(minLat).toBeCloseTo(43.2);
    expect(maxLat).toBeCloseTo(44.1);
  });

  test("fills the rest with places further away, without repeats", async () => {
    mockPlaces(["a", "b"], ["b", "x", "y", "z", "w"]);
    const result = await fetchMapboxPlaces("cafe", toronto);
    expect(ids(result)).toEqual(["a", "b", "x", "y", "z"]);
  });

  test("keeps the local places when the wider search fails", async () => {
    mockPlaces(["a"], null);
    expect(ids(await fetchMapboxPlaces("cafe", toronto))).toEqual(["a"]);
  });

  test("fails when there is nothing to show", async () => {
    mockPlaces([], null);
    await expect(fetchMapboxPlaces("cafe", toronto)).rejects.toThrow();
  });

  test("keeps the box within the world's bounds", async () => {
    const params = mockPlaces(["a", "b", "c", "d", "e"], []);
    await fetchMapboxPlaces("cafe", { latitude: 89.9, longitude: 179.9 });
    const box = params()[0].get("bbox")!.split(",").map(Number);
    expect(box[2]).toBe(180);
    expect(box[3]).toBe(90);
  });

  test("leans on the IP's area when the position is unknown", async () => {
    const params = mockPlaces([], ["x"]);
    expect(ids(await fetchMapboxPlaces("cafe", null))).toEqual(["x"]);
    expect(params()[0].get("proximity")).toBe("ip");
  });
});
