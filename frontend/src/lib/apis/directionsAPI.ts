import { Locatable } from "@/types/location";
import { Checkpoint, Route } from "@/types/route";

export const hasLocation = (p: Locatable): p is Checkpoint =>
  p.location?.latitude != null && p.location?.longitude != null;

// Directions needs at least two coordinates
export const routable = (points: Locatable[]) =>
  points.filter(hasLocation).length >= 2;

// Routes from start through the stops that have a location, in order. Every
// such stop is a checkpoint, also when the start (the driver) has no location
// and the route begins at the first stop. The full-detail path comes back as
// a polyline6 string, about 4 bytes per point. legs has the meters between
// consecutive coordinates: one per checkpoint, or one fewer when the route
// begins at the first stop.
export const fetchRoute = async ([
  start,
  ...stops
]: Locatable[]): Promise<Route> => {
  const checkpoints = stops
    .filter(hasLocation)
    .map(({ id, name, color, location }) => ({ id, name, color, location }));

  const coords = [start, ...checkpoints].filter(hasLocation);
  if (!routable(coords)) {
    throw new Error("A route needs at least two places with a location");
  }
  const routeStr = coords
    .map(({ location }) => `${location.longitude},${location.latitude}`)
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
    legs: route.legs.map((leg: { distance: number }) => leg.distance),
    checkpoints,
  };
};
