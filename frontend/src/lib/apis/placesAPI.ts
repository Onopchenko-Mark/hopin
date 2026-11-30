import { Coordinates } from "@/types/location";

// Places matching the query, nearest to `near` first when it is given
export const fetchMapboxPlaces = async (
  query: string,
  near?: Coordinates,
): Promise<any> => {
  if (!query) return Promise.resolve([]);

  const proximity = near ? `&proximity=${near.longitude},${near.latitude}` : "";
  const res = await fetch(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
      query,
    )}.json?autocomplete=true&limit=5${proximity}&access_token=${
      process.env.NEXT_PUBLIC_MAPBOX_TOKEN
    }`,
  );
  if (!res.ok) {
    throw new Error("Failed to fetch places");
  }
  return await res.json();
};
