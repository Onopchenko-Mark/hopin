import { Coordinates } from "@/types/location";

// The fields used from a Mapbox Geocoding v5 feature
export type PlaceFeature = {
  id: string;
  place_name: string;
  center: [number, number];
  text: string;
};

const LIMIT = 5;
// Half the side of the box searched first, about 50 km
const LOCAL_RADIUS_DEG = 0.45;

const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v));

// A box around `near`, as Mapbox's bbox: minLon,minLat,maxLon,maxLat. Away
// from the equator a degree of longitude is shorter, so the box is widened
// to stay about as wide as it is tall.
const bboxAround = ({ latitude, longitude }: Coordinates) => {
  const lonRadius =
    LOCAL_RADIUS_DEG / Math.max(Math.cos((latitude * Math.PI) / 180), 0.2);
  return [
    clamp(longitude - lonRadius, 180),
    clamp(latitude - LOCAL_RADIUS_DEG, 90),
    clamp(longitude + lonRadius, 180),
    clamp(latitude + LOCAL_RADIUS_DEG, 90),
  ].join(",");
};

const search = async (query: string, params: string) => {
  const res = await fetch(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
      query,
    )}.json?autocomplete=true&limit=${LIMIT}${params}&access_token=${
      process.env.NEXT_PUBLIC_MAPBOX_TOKEN
    }`,
  );
  if (!res.ok) throw new Error("Failed to fetch places");
  const data = await res.json();
  return (data?.features ?? []) as PlaceFeature[];
};

// Places matching the query. Proximity alone is a soft hint that well-known
// places elsewhere outrank, so places in the area around `near` come first,
// then the best matches beyond it fill the rest of the list. Without `near`
// the results lean towards the area of the requester's IP address.
export const fetchMapboxPlaces = async (
  query: string,
  near?: Coordinates | null,
): Promise<{ features: PlaceFeature[] }> => {
  if (!query) return { features: [] };
  if (!near) return { features: await search(query, "&proximity=ip") };

  const proximity = `&proximity=${near.longitude},${near.latitude}`;
  const local = await search(query, `${proximity}&bbox=${bboxAround(near)}`);
  if (local.length >= LIMIT) return { features: local };

  const ids = new Set(local.map((f) => f.id));
  // Local matches are still worth showing if the wider search fails
  const wider = (
    await search(query, proximity).catch((error) => {
      if (!local.length) throw error;
      return [];
    })
  ).filter((f) => !ids.has(f.id));
  return { features: [...local, ...wider].slice(0, LIMIT) };
};
