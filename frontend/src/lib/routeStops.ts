import type { Announcements, UniqueIdentifier } from "@dnd-kit/core";
import type { Locatable } from "@/types/location";
import type { RouteStop } from "@/types/route";
import type { User } from "@/types/user";

// The driver's default order: pick up every other member, then drop everyone
// off, the driver last. Members are longest-standing first.
export const routeStops = (members: User[], driverId?: string): RouteStop[] => {
  const driver = members.find((m) => m.id === driverId);
  const others = members.filter((m) => m !== driver);
  return [
    ...others.map((user) => ({
      kind: "pickup" as const,
      id: `${user.id}:pickup`,
      user,
    })),
    ...[...others, ...(driver ? [driver] : [])].flatMap((user) =>
      user.destination
        ? [
            {
              kind: "dropoff" as const,
              id: `${user.id}:dropoff`,
              user,
              place: user.destination,
            },
          ]
        : [],
    ),
  ];
};

// Where a stop is, in the member's color. It keeps the stop's id, which says
// whose stop it is: a trip started from the route finds its riders by it.
export const stopLocation = (stop: RouteStop): Locatable =>
  stop.kind === "pickup"
    ? { ...stop.user, id: stop.id }
    : { ...stop.place, id: stop.id, color: stop.user.color };

// A stop as the driver's list names it
export const stopName = (stop: RouteStop) =>
  stop.kind === "pickup"
    ? `the pickup of ${stop.user.name}`
    : `the drop-off of ${stop.user.name} at ${stop.place.name}`;

// What a screen reader hears while a stop is dragged: names and positions
// among the stops that can move, never their ids. moved tells apart the
// first over-itself event right after pick-up, which says nothing new.
export const stopAnnouncements = (
  stops: RouteStop[],
  moved: { current: boolean },
): Announcements => {
  const at = (id: UniqueIdentifier) => stops.findIndex((s) => s.id === id);
  const name = (id: UniqueIdentifier) =>
    at(id) < 0 ? "a stop" : stopName(stops[at(id)]);
  const Name = (id: UniqueIdentifier) =>
    name(id)[0].toUpperCase() + name(id).slice(1);
  // Left out for a stop gone meanwhile
  const pos = (id: UniqueIdentifier, prefix: string) =>
    at(id) < 0 ? "" : `${prefix}stop ${at(id) + 1} of ${stops.length}`;
  return {
    onDragStart: ({ active }) => {
      moved.current = false;
      return `Picked up ${name(active.id)}${pos(active.id, ", ")}.`;
    },
    onDragOver: ({ active, over }) => {
      if (over?.id === active.id && !moved.current) return undefined;
      moved.current = true;
      if (!over) return `${Name(active.id)} is not over the list.`;
      if (over.id === active.id) {
        return `${Name(active.id)} is back${pos(active.id, " at ")}.`;
      }
      const side = at(over.id) < at(active.id) ? "before" : "after";
      const to = pos(over.id, "");
      return `${Name(active.id)} is now ${to && `${to}, `}${side} ${name(over.id)}.`;
    },
    onDragEnd: ({ active, over }) =>
      over && over.id !== active.id
        ? `Dropped ${name(active.id)}${pos(over.id, " at ")}.`
        : `Dropped ${name(active.id)}. The order did not change.`,
    onDragCancel: ({ active }) =>
      `Cancelled. ${Name(active.id)} stays${pos(active.id, " at ")}.`,
  };
};
