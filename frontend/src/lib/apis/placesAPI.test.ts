import { afterEach, describe, expect, test, vi } from "vitest";
import { fetchMapboxPlaces } from "./placesAPI";

// Answers like the Search Box API and returns the query parameters sent
const mockSearchBox = (features: object[], status = 200) => {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () =>
    status === 200
      ? Response.json({ features })
      : new Response(null, { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return () => new URL(fetchMock.mock.calls[0][0]).searchParams;
};

const feature = (
  name: string,
  full_address: string | null,
  place_formatted = "",
) => ({
  geometry: { coordinates: [-79.38, 43.65] },
  properties: { mapbox_id: name, name, full_address, place_formatted },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchMapboxPlaces", () => {
  test("searches nearest the user first", async () => {
    const params = mockSearchBox([
      feature("Popeyes", "273 Yonge St, Toronto, Canada"),
    ]);
    const { features } = await fetchMapboxPlaces("popeyes", {
      latitude: 43.65,
      longitude: -79.38,
    });

    expect(params().get("q")).toBe("popeyes");
    expect(params().get("proximity")).toBe("-79.38,43.65");
    expect(features).toEqual([
      {
        id: "Popeyes",
        text: "Popeyes",
        place_name: "Popeyes, 273 Yonge St, Toronto, Canada",
        center: [-79.38, 43.65],
      },
    ]);
  });

  test("names each place once, with its area", async () => {
    mockSearchBox([
      feature("100 Queen St W", "100 Queen St W, Toronto"),
      feature("Pizza", "Pizzeria Rd, Toronto"),
      feature("Toronto", null, "Ontario, Canada"),
      feature("Canada", null),
    ]);
    const { features } = await fetchMapboxPlaces("x", null);
    expect(features.map((f) => f.place_name)).toEqual([
      "100 Queen St W, Toronto",
      "Pizza, Pizzeria Rd, Toronto",
      "Toronto, Ontario, Canada",
      "Canada",
    ]);
  });

  test("skips places that cannot be picked", async () => {
    mockSearchBox([
      { properties: { mapbox_id: "a", name: "No point" } },
      feature("", "Somewhere"),
      feature("Popeyes", "273 Yonge St"),
    ]);
    const { features } = await fetchMapboxPlaces("x", null);
    expect(features.map((f) => f.id)).toEqual(["Popeyes"]);
  });

  test("sends the query intact", async () => {
    const params = mockSearchBox([]);
    await fetchMapboxPlaces("cafe & bar #1", null);
    expect(params().get("q")).toBe("cafe & bar #1");
  });

  test("leans on the IP's area when the position is unknown", async () => {
    const params = mockSearchBox([]);
    await fetchMapboxPlaces("cafe", null);
    expect(params().get("proximity")).toBe("ip");
  });

  test("fails when Mapbox does", async () => {
    mockSearchBox([], 500);
    await expect(fetchMapboxPlaces("cafe", null)).rejects.toThrow();
  });
});
