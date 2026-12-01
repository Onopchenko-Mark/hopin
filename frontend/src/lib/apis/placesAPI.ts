import { Coordinates } from "@/types/location";

// A suggestion as the destination input shows it
export type PlaceFeature = {
  id: string;
  place_name: string;
  center: [number, number];
  text: string;
};

// The fields used from a Mapbox Search Box feature
type SearchBoxFeature = {
  geometry?: { coordinates: [number, number] };
  properties: {
    mapbox_id: string;
    name: string;
    full_address?: string | null;
    place_formatted?: string;
  };
};

// A suggestion can only be picked if it has a point and a name
const toPlaces = ({ geometry, properties: p }: SearchBoxFeature) => {
  if (!geometry?.coordinates || !p?.name) return [];
  const address = p.full_address || p.place_formatted;
  // An address's name is already the start of its full address
  const named =
    !address || address === p.name || address.startsWith(`${p.name},`);
  return [
    {
      id: p.mapbox_id,
      text: p.name,
      place_name: named ? address || p.name : `${p.name}, ${address}`,
      center: geometry.coordinates,
    },
  ];
};

// Places matching the query, nearest to `near` first, or to the requester's
// IP address without it. The Search Box API knows businesses such as
// restaurant chains by name, which the Geocoding API mostly does not, so a
// search for one found only far away places that happened to be in its data.
export const fetchMapboxPlaces = async (
  query: string,
  near?: Coordinates | null,
): Promise<{ features: PlaceFeature[] }> => {
  if (!query) return { features: [] };

  const proximity = near ? `${near.longitude},${near.latitude}` : "ip";
  const res = await fetch(
    `https://api.mapbox.com/search/searchbox/v1/forward?q=${encodeURIComponent(
      query,
    )}&auto_complete=true&limit=5&proximity=${proximity}&access_token=${
      process.env.NEXT_PUBLIC_MAPBOX_TOKEN
    }`,
  );
  if (!res.ok) throw new Error("Failed to fetch places");
  const data = await res.json();
  return { features: (data?.features ?? []).flatMap(toPlaces) };
};
