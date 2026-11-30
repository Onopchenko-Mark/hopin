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
