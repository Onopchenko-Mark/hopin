import { Coordinates, Locatable, Place } from "./location";
import { User } from "./user";

// A stop the driver makes: picking a member up where they are, or dropping
// them off at their destination
export type RouteStop =
  | { kind: "pickup"; id: string; user: User }
  | { kind: "dropoff"; id: string; user: User; place: Place };

// A stop as the route stores it
export type Checkpoint = Required<Locatable> & { location: Coordinates };

// The full route from start to end
export type Route = {
  geometry: string; // The path as a polyline6 string (Mapbox Directions)
  distance: number; // Total distance of the route (all legs) in meters
  duration: number; // Total duration of the route (all legs) in seconds
  // Meters between consecutive coordinates of the route. Missing on a route
  // saved before legs were kept, which must be regenerated to start a trip.
  legs?: number[];
  checkpoints: Checkpoint[]; // Every stop after the start
  // Only sent during a trip: meters from the last stop done (or the trip's
  // start) to where the route starts
  drivenMeters?: number;
};
