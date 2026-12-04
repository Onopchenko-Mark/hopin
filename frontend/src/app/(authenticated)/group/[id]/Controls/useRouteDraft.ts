import { useReducer, useState } from "react";
import { createGroupRoute, useGroupStore } from "@/stores/GroupStore";
import { routeStops, stopLocation } from "@/lib/routeStops";
import {
  arrange,
  draftReducer,
  planRoute,
  startDraft,
  stopsKey,
} from "@/lib/routeDraft";

// The driver's list of stops as they reorder it, kept apart from the group's
// members so that a member update keeps their order, and whether the route
// needs updating to match it
export default function useRouteDraft() {
  const members = useGroupStore((s) => s.group?.members);
  const driver = useGroupStore((s) => s.group?.driver);
  const route = useGroupStore((s) => s.group?.route);
  const trip = useGroupStore((s) => s.group?.activeTrip);
  const isRouteUpToDate = useGroupStore((s) => s.isRouteUpToDate);
  const fresh = routeStops(members ?? [], driver?.id);
  const [draft, dispatch] = useReducer(draftReducer, null, () =>
    startDraft(fresh, route),
  );
  const [updating, setUpdating] = useState(false);

  const stops = arrange(fresh, draft.order);
  const plan = planRoute(stops, trip, route, driver);
  const canUpdate =
    stopsKey(stops) !== draft.savedKey || !isRouteUpToDate || plan.outdated;

  const move = (from: string, to: string) =>
    dispatch({ type: "move", stops, from, to });

  // Only the list as sent counts as saved, so a change made meanwhile still
  // needs its own update and a failed one can be retried
  const update = async () => {
    if (!driver || !canUpdate || updating) return;
    const key = stopsKey(stops);
    setUpdating(true);
    const saved = await createGroupRoute([
      driver,
      ...plan.toRoute.map(stopLocation),
    ]);
    setUpdating(false);
    if (saved) dispatch({ type: "saved", key });
  };

  return { stops, ...plan, trip, route, canUpdate, updating, move, update };
}
