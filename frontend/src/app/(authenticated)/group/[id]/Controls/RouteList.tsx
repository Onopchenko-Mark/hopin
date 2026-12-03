import { useEffect, useRef, useState } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  RefreshCcw as RefreshIcon,
  EllipsisVerticalIcon as DragIcon,
  MapPin,
  Check,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  createGroupRoute,
  resyncGroup,
  updateActiveTrip,
  useGroupStore,
} from "@/stores/GroupStore";
import UserInfo, { LocationButton } from "../MemberOverview/UserInfo";
import { Route, RouteStop } from "@/types/route";
import { Coordinates } from "@/types/location";
import Button from "@/components/buttons/Button";
import { focusMain } from "@/components/Dialog";
import { routeStops, stopAnnouncements, stopLocation } from "@/lib/routeStops";
import StartTripButton from "../Trip/StartTripButton";
import EmptyState from "@/components/EmptyState";
import GroupCode from "@/components/GroupCode";
import { tripApi } from "@/lib/apis/tripAPI";
import { checkOffText, tripStopLabel } from "@/lib/tripStops";
import { ApiError } from "@/utils/apiUtils";
import { routable } from "@/lib/apis/directionsAPI";

// What makes the driver's route out of date: the stops and where drop-offs are
const stopsKey = (stops: RouteStop[]) =>
  JSON.stringify(
    stops.map((s) => [s.id, s.kind === "dropoff" ? s.place.id : null]),
  );

// Whether the stored route has every stop the list has, in any order: each
// pickup of a member with a location, and each drop-off where it is now. A
// route saved before checkpoints were named by their stop, or before legs
// were kept, never matches. It must also start at the driver exactly when
// they have a location: one made before it arrived leaves out the drive to
// the first stop. The trip's stops already done, and pickups of riders
// aboard since its start, are not compared.
const routeMatches = (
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

// Main component for the reorderable route list. The driver starts the route
// and is not in the list, but their drop-off is. During a trip the driver
// checks its stops off in order: those done stay on top, locked, and the
// rest can still be reordered and the route regenerated from where they are.
const RouteList = () => {
  const groupId = useGroupStore((s) => s.group?.id);
  const joinCode = useGroupStore((s) => s.group?.joinCode);
  const members = useGroupStore((s) => s.group?.members);
  const driver = useGroupStore((s) => s.group?.driver);
  const [items, setItems] = useState<RouteStop[]>([]);
  const [hasChanged, setHasChanged] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const isRouteUpToDate = useGroupStore((s) => s.isRouteUpToDate);
  const route = useGroupStore((s) => s.group?.route);
  const trip = useGroupStore((s) => s.group?.activeTrip);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  // Counts the driver's changes, to tell one made while a route is saved
  const edits = useRef(0);

  const done = trip?.stops.slice(0, trip.doneStops) ?? [];
  const doneIds = done.map((s) => s.id);
  const next = trip?.stops[trip.doneStops];
  // Riders on the trip without a pickup are aboard since its start
  const aboard = (trip?.participants ?? [])
    .filter(
      (p) =>
        !trip!.stops.some(
          (s) => s.participantId === p.id && s.kind === "pickup",
        ),
    )
    .map((p) => `${p.userId}:pickup`);
  const remaining = items.filter(
    (item) => !doneIds.includes(item.id) && !aboard.includes(item.id),
  );
  // During a trip a pickup not yet done stays where the stored route has it,
  // also once the rider's live location is gone (e.g. they signed out)
  const pending = trip?.stops.slice(trip.doneStops) ?? [];
  const toRoute = remaining.map((s) => {
    const at =
      s.kind === "pickup" &&
      !s.user.location &&
      pending.some((p) => p.id === s.id && p.kind === "pickup") &&
      route?.checkpoints.find((c) => c.id === s.id)?.location;
    return at ? { ...s, user: { ...s.user, location: at } } : s;
  });

  // Whether the stops left make a route: the points Update route sends
  const canRoute = routable([
    ...(driver ? [driver] : []),
    ...toRoute.map(stopLocation),
  ]);
  // Only show regenerate button after initialization and when there are
  // actual changes, or the stored route misses some or is missing (it is
  // not compared when the page loads)
  const canRegenerate =
    isInitialized &&
    (hasChanged ||
      !isRouteUpToDate ||
      (!route && canRoute) ||
      (!!route && !routeMatches(route, toRoute, !!driver?.location, doneIds)));

  // Keeps the driver's order for stops that are still there and appends new
  // ones, with fresh member data. At first they are in the stored route's
  // order, so that a trip's next stop comes first.
  useEffect(() => {
    setItems((currentItems) => {
      const fresh = new Map(
        routeStops(members ?? [], driver?.id).map((stop) => [stop.id, stop]),
      );
      const kept = currentItems.flatMap((item) => {
        const stop = fresh.get(item.id);
        fresh.delete(item.id);
        return stop ? [stop] : [];
      });
      const order = isInitialized
        ? []
        : (useGroupStore
            .getState()
            .group?.route?.checkpoints.map((c) => c.id) ?? []);
      const rank = (stop: RouteStop) =>
        order.includes(stop.id) ? order.indexOf(stop.id) : order.length;
      const synchronizedItems = [...kept, ...fresh.values()].sort(
        (a, b) => rank(a) - rank(b),
      );

      // Only set hasChanged if component is already initialized
      if (
        isInitialized &&
        stopsKey(currentItems) !== stopsKey(synchronizedItems)
      ) {
        setHasChanged(true);
        edits.current++;
      }

      // Mark as initialized after first render
      if (!isInitialized) {
        setIsInitialized(true);
      }

      return synchronizedItems;
    });
  }, [members, driver?.id, isInitialized]);

  const moved = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      setItems((currentItems) => {
        const oldIndex = currentItems.findIndex(
          (item) => item.id === active.id,
        );
        const newIndex = currentItems.findIndex((item) => item.id === over.id);

        if (oldIndex !== -1 && newIndex !== -1) {
          const reorderedItems = arrayMove(currentItems, oldIndex, newIndex);
          setHasChanged(true); // Mark as changed when order changes
          edits.current++;
          return reorderedItems;
        }

        return currentItems;
      });
    }
  };

  // Update route gives way to Start trip, each taking the focused button
  // away. A removed button fires no blur, so this stays set and the next
  // action, or without one (during a trip) the page's <main>, gets focus
  // instead of <body>. Focus left on the group itself, while the button was
  // disabled saving, moves on as well.
  const actions = useRef<HTMLDivElement>(null);
  const actionsFocused = useRef(false);
  useEffect(() => {
    const el = actions.current;
    if (!el) actionsFocused.current = false;
    if (!el || !actionsFocused.current) return;
    const at = document.activeElement;
    if (at !== el && el.contains(at)) return;
    const button = el.querySelector<HTMLElement>("button:not(:disabled)");
    if (button) {
      button.focus();
    } else if (el.querySelector("button")) {
      el.focus();
    } else {
      actionsFocused.current = false;
      focusMain();
    }
  });

  // A check-off or Undo pressed from the keyboard moves to another row, or
  // goes: once the trip is saved, focus goes to the same kind of button,
  // else the other kind, else <main>. Not if focus has moved on meanwhile.
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<"checkoff" | "undo" | null>(null);
  useEffect(() => {
    const want = refocus.current;
    if (saving || !want) return;
    refocus.current = null;
    const active = document.activeElement;
    if (active !== document.body && !active?.closest("[data-trip-action]")) {
      return;
    }
    const find = (role: string) =>
      root.current?.querySelector<HTMLElement>(
        `[data-trip-action="${role}"]:not(:disabled)`,
      );
    const target = find(want) ?? find(want === "undo" ? "checkoff" : "undo");
    if (target) target.focus();
    else focusMain();
  });

  // The list stays changed until saved, so a failure can be retried and no
  // trip starts from the old order meanwhile
  const handleRegenerate = async () => {
    if (!canRegenerate || regenerating) return;
    const at = edits.current;
    setRegenerating(true);
    const saved = await createGroupRoute([
      driver!,
      ...toRoute.map(stopLocation),
    ]);
    setRegenerating(false);
    // A change made while saving still needs its own update
    if (saved && edits.current === at) setHasChanged(false);
  };

  // Checks off the next stop, or with one fewer undoes the last. A trip
  // that changed meanwhile is refused and read again.
  const setDoneStops = async (doneStops: number, stopId?: string) => {
    setSaving(true);
    try {
      updateActiveTrip(
        await tripApi.progress(groupId!, {
          from: done.length,
          doneStops,
          stopId: stopId ?? null,
        }),
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not update the trip.",
      );
      if (error instanceof ApiError && error.status === 409) resyncGroup();
    } finally {
      setSaving(false);
    }
  };
  const stopButton = (
    text: string,
    doneStops: number,
    role: "checkoff" | "undo",
    stopId?: string,
  ) => (
    <Button
      text={text}
      variant="outline"
      className="shrink-0 px-3 py-1 text-sm"
      disabled={saving}
      data-trip-action={role}
      onClick={(e) => {
        // A mouse click on a button without focus leaves focus alone
        refocus.current =
          e.currentTarget === document.activeElement ? role : null;
        setDoneStops(doneStops, stopId);
      }}
    />
  );
  const checkOff =
    trip &&
    next &&
    stopButton(checkOffText(next), done.length + 1, "checkoff", next.id);
  const colorOf = (participantId: string | null) =>
    trip?.participants.find((p) => p.id === participantId)?.color;

  // Nobody to pick up and nowhere to go yet: say how stops get here
  if (items.length === 0 && !trip && !canRegenerate) {
    return (
      <EmptyState
        title="No stops yet"
        action={joinCode && <GroupCode code={joinCode} />}
      >
        Pickups and drop-offs show up here as riders join with the group code.
      </EmptyState>
    );
  }

  return (
    <div
      ref={root}
      className="w-full min-h-0 overflow-y-auto flex flex-col px-3 pb-3 gap-3 items-center"
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{ announcements: stopAnnouncements(remaining, moved) }}
      >
        <SortableContext
          items={remaining}
          strategy={verticalListSortingStrategy}
        >
          <div className="w-full flex flex-col gap-2 pt-1">
            {trip &&
              done.map((stop, i) => (
                <TripStopRow
                  key={i}
                  label={tripStopLabel(stop, trip, true)}
                  color={colorOf(stop.participantId)}
                  done
                  action={
                    i === done.length - 1 &&
                    stopButton("Undo", done.length - 1, "undo", stop.id)
                  }
                />
              ))}
            {/* A next stop the list does not have: a member who left */}
            {trip && next && !remaining.some((i) => i.id === next.id) && (
              <TripStopRow
                label={tripStopLabel(next, trip)}
                color={colorOf(next.participantId)}
                action={checkOff}
              />
            )}
            {/* A pending pickup kept where the route has it is on it */}
            {toRoute.map((item) => (
              <SortableRouteItem
                key={item.id}
                item={item}
                action={item.id === next?.id && checkOff}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      <div
        ref={actions}
        tabIndex={-1}
        onFocus={() => (actionsFocused.current = true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            actionsFocused.current = false;
          }
        }}
        className="flex flex-col items-center outline-none empty:hidden"
      >
        {canRegenerate ? (
          <Button
            text={regenerating ? "Updating route..." : "Update route"}
            Icon={RefreshIcon}
            className="px-5 py-2 text-base"
            disabled={regenerating}
            onClick={handleRegenerate}
          />
        ) : (
          !trip &&
          (route ? (
            <StartTripButton />
          ) : (
            <p className="text-sm text-gray-600 text-center">
              The route is made once riders share where they are.
            </p>
          ))
        )}
      </div>
    </div>
  );
};

export default RouteList;

// A stop of the trip outside the reorderable list: one done, or a next one
// the group no longer has. A stop with no member color (a deleted account,
// or nobody's stop) gets a neutral bar.
const TripStopRow = ({
  label,
  color,
  done = false,
  action,
}: {
  label: string;
  color?: string | null;
  done?: boolean;
  action?: React.ReactNode;
}) => (
  <div
    className="bg-surface w-full flex items-center gap-2 py-2 px-2 rounded-lg border-l-4"
    style={{ borderLeftColor: color ?? "var(--color-gray-300)" }}
  >
    {done && <Check aria-label="Done" className="w-5 h-5 text-green-700" />}
    <span
      className={`flex-1 min-w-0 truncate ${done ? "text-gray-600" : "text-gray-800 font-medium"}`}
    >
      {label}
    </span>
    {action}
  </div>
);

// Component for a single sortable route item, with the trip's check-off
// action when it is the next stop
const SortableRouteItem = ({
  item,
  action,
}: {
  item: RouteStop;
  action?: React.ReactNode;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  // A pickup without a location is not on the route: shown, but muted
  const offRoute = item.kind === "pickup" && !item.user.location;
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    // The member's color marks the stop, as on the map
    borderLeftColor: item.user.color,
    // The same color at 8%; color-mix takes hsl() as well as hex colors
    backgroundColor: offRoute
      ? undefined
      : `color-mix(in srgb, ${item.user.color} 8%, transparent)`,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-surface w-full flex items-center gap-2 py-2 pl-1 pr-2 rounded-lg border-l-4 ${
        offRoute ? "border-dashed" : ""
      } ${isDragging ? "opacity-60 shadow-md" : ""}`}
    >
      {/* Space picks the stop up, the arrow keys move it, Space drops it.
          A finger on it drags rather than scrolls the list. */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={
          item.kind === "pickup"
            ? `Move the pickup of ${item.user.name}`
            : `Move the drop-off of ${item.user.name}`
        }
        className="cursor-grab touch-none select-none rounded-lg p-1 bg-surface hover:bg-gray-100 transition-colors"
      >
        <DragIcon className="w-4 h-4 text-gray-600" />
      </button>
      <div className="flex-1 min-w-0">
        <RouteItemContent item={item} />
      </div>
      {action}
    </div>
  );
};

// Component to render the content of a route item
const RouteItemContent = ({ item }: { item: RouteStop }) =>
  item.kind === "pickup" ? (
    <UserInfo user={item.user} noLocation="No location yet, not on the route" />
  ) : (
    <DropoffInfo item={item} />
  );

// Component for displaying where a member is dropped off
const DropoffInfo = ({
  item: { user, place },
}: {
  item: Extract<RouteStop, { kind: "dropoff" }>;
}) => {
  return (
    <div className="w-full flex justify-between items-center rounded-md overflow-hidden gap-2">
      <div className="flex gap-3 items-center min-w-0 flex-1">
        <div className="flex-shrink-0">
          {/* Filled in the member color; the outline keeps every hue
              visible in both themes */}
          <MapPin
            aria-hidden
            className="w-6 h-6 text-gray-900"
            fill={user.color}
            strokeWidth={1.5}
          />
        </div>
        <div className="flex flex-col gap-0 items-start min-w-0 flex-1">
          <div className="text-base text-gray-800 font-medium truncate w-full">
            {place.name}
          </div>
          <div
            className="label text-gray-500 truncate w-full"
            title={place.address}
          >
            Drop off {user.name}
          </div>
        </div>
      </div>
      <div className="flex-shrink-0">
        <LocationButton location={place.location} name={place.name} />
      </div>
    </div>
  );
};
