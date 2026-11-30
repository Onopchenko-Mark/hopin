import { Locatable } from "@/types/location";
import { Checkpoint, Route } from "@/types/route";

// Routes through the points that have a location, in order. The full-detail
// path comes back as a polyline6 string, about 4 bytes per point.
export const fetchRoute = async (points: Locatable[]): Promise<Route> => {
  const checkpoints = points
    .filter(
      (p) => p.location?.latitude != null && p.location?.longitude != null,
    )
    .map(({ id, name, color, location }) => ({ id, name, color, location }));

  const routeStr = checkpoints
    .map(({ location }) => `${location!.longitude},${location!.latitude}`)
    .join(";");

  const res = await fetch(
    `https://api.mapbox.com/directions/v5/mapbox/driving/${routeStr}?overview=full&geometries=polyline6&access_token=${process.env.NEXT_PUBLIC_MAPBOX_TOKEN}`,
  );

  if (!res.ok) throw new Error("Failed to fetch directions");
  const data = await res.json();
  const route = data?.routes?.[0];
  if (!route) throw new Error("No route found");

  return {
    geometry: route.geometry,
    distance: route.distance,
    duration: route.duration,
    checkpoints: checkpoints.slice(1) as Checkpoint[],
  };
};
