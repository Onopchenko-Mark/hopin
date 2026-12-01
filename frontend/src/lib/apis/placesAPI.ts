import { Coordinates } from "@/types/location";

// The fields used from a Mapbox Geocoding v5 feature
export type PlaceFeature = {
  id: string;
  place_name: string;
  center: [number, number];
  text: string;
};

// Places matching the query, nearest to `near` first when it is given
export const fetchMapboxPlaces = async (
  query: string,
  near?: Coordinates | null,
): Promise<{ features: PlaceFeature[] }> => {
  if (!query) return { features: [] };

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
