import { arrayMove } from "@dnd-kit/sortable";
import type { Coordinates } from "@/types/location";
import type { Route, RouteStop } from "@/types/route";
import type { ActiveTrip } from "@/types/trip";
import type { User } from "@/types/user";
import { routable } from "@/lib/apis/directionsAPI";
import { stopLocation } from "@/lib/routeStops";

// The driver's order of the stops, and the key of the list last saved as the
// route. The list is changed exactly when its key differs from the saved one.
export type Draft = { order: string[]; savedKey: string };

export type DraftAction =
  | { type: "move"; stops: RouteStop[]; from: string; to: string }
  | { type: "saved"; key: string };

// The stops in order and where each drop-off is, which is what a route
// depends on
export const stopsKey = (stops: RouteStop[]) =>
  JSON.stringify(
    stops.map((s) => [s.id, s.kind === "dropoff" ? s.place.id : null]),
  );

// The stops in the driver's order. Stops the order lacks, such as those of a
// member who just joined, go last in their default order.
export const arrange = (stops: RouteStop[], order: string[]) => {
  const rank = (stop: RouteStop) => {
    const i = order.indexOf(stop.id);
    return i < 0 ? order.length : i;
  };
  return [...stops].sort((a, b) => rank(a) - rank(b));
};

// The list starts in the stored route's order, so that a trip's next stop
// comes first, and counts as saved
export const startDraft = (stops: RouteStop[], route?: Route | null): Draft => {
  const first = arrange(stops, route?.checkpoints.map((c) => c.id) ?? []);
  return { order: first.map((s) => s.id), savedKey: stopsKey(first) };
};

export const draftReducer = (draft: Draft, action: DraftAction): Draft => {
  if (action.type === "saved") return { ...draft, savedKey: action.key };
  const ids = action.stops.map((s) => s.id);
  const from = ids.indexOf(action.from);
  const to = ids.indexOf(action.to);
  if (from < 0 || to < 0 || from === to) return draft;
  return { ...draft, order: arrayMove(ids, from, to) };
};

// Whether the stored route has every stop the list has, in any order: each
// pickup of a member with a location, and each drop-off where it is now. It
// must start at the driver exactly when they have a location, because one
// made before that leaves out the drive to the first stop. Stops the trip
// has done are not compared. A route saved before legs were kept never
// matches.
export const routeMatches = (
  route: Route,
  stops: RouteStop[],
  driverHasLocation: boolean,
  doneIds: (string | undefined)[],
) => {
  if (!route.legs) return false;
  const startsAtDriver = route.legs.length === route.checkpoints.length;
  if (startsAtDriver !== driverHasLocation) return false;
  const key = (id: string, at: Coordinates) =>
    id.endsWith(":dropoff") ? `${id}@${at.latitude},${at.longitude}` : id;
  const want = stops.flatMap((s) =>
    s.kind === "dropoff"
      ? [key(s.id, s.place.location)]
      : s.user.location
        ? [s.id]
        : [],
  );
  const have = route.checkpoints
    .filter((c) => !doneIds.includes(c.id))
    .map((c) => key(c.id, c.location));
  return JSON.stringify(want.sort()) === JSON.stringify(have.sort());
};

// The list set against the trip in progress: the stops done, the next one,
// the stops still to reorder, and those as the route goes through them.
// outdated says the stored route is missing although the stops make one, or
// does not match them.
export const planRoute = (
  stops: RouteStop[],
  trip: ActiveTrip | null | undefined,
  route: Route | null | undefined,
  driver: User | null | undefined,
) => {
  const done = trip ? trip.stops.slice(0, trip.doneStops) : [];
  const pending = trip ? trip.stops.slice(trip.doneStops) : [];
  const doneIds = done.map((s) => s.id);
  // Riders on the trip without a pickup were aboard since its start
  const pickups = (trip?.stops ?? []).filter((s) => s.kind === "pickup");
  const aboard = (trip?.participants ?? [])
    .filter((p) => !pickups.some((s) => s.participantId === p.id))
    .map((p) => `${p.userId}:pickup`);
  const remaining = stops.filter(
    (s) => !doneIds.includes(s.id) && !aboard.includes(s.id),
  );
  // A pickup the trip still has to make stays where the stored route has it,
  // also once the rider's live location is gone (they signed out, say)
  const toRoute = remaining.map((s) => {
    const at =
      s.kind === "pickup" &&
      !s.user.location &&
      pending.some((p) => p.id === s.id && p.kind === "pickup") &&
      route?.checkpoints.find((c) => c.id === s.id)?.location;
    return at ? { ...s, user: { ...s.user, location: at } } : s;
  });
  const outdated = route
    ? !routeMatches(route, toRoute, !!driver?.location, doneIds)
    : routable([...(driver ? [driver] : []), ...toRoute.map(stopLocation)]);
  return { done, next: pending.at(0), remaining, toRoute, outdated };
};
