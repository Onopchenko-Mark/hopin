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
} from "lucide-react";
import { createGroupRoute, useGroupStore } from "@/stores/GroupStore";
import UserInfo, { LocationButton } from "../MemberOverview/UserInfo";
import { Route, RouteStop } from "@/types/route";
import { Coordinates } from "@/types/location";
import Button from "@/components/buttons/Button";
import { routeStops, stopLocation } from "@/lib/routeStops";
import StartTripButton from "../Trip/StartTripButton";
import EmptyState from "@/components/EmptyState";
import GroupCode from "@/components/GroupCode";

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
// the first stop.
const routeMatches = (
  route: Route,
  stops: RouteStop[],
  driverHasLocation: boolean,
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
  const have = route.checkpoints.map((c) => key(c.id, c.location));
  return JSON.stringify(want.sort()) === JSON.stringify(have.sort());
};

// Main component for the reorderable route list. The driver starts the route
// and is not in the list, but their drop-off is.
const RouteList = () => {
  const groupId = useGroupStore((s) => s.group?.id);
  const members = useGroupStore((s) => s.group?.members);
  const driver = useGroupStore((s) => s.group?.driver);
  const [items, setItems] = useState<RouteStop[]>([]);
  const [hasChanged, setHasChanged] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const isRouteUpToDate = useGroupStore((s) => s.isRouteUpToDate);
  const route = useGroupStore((s) => s.group?.route);
  // The route cannot change while a trip is in progress
  const locked = useGroupStore((s) => !!s.group?.activeTrip);

  // Only show regenerate button after initialization and when there are
  // actual changes, or the stored route misses some (it is not compared
  // when the page loads)
  const canRegenerate =
    !locked &&
    isInitialized &&
    (hasChanged ||
      !isRouteUpToDate ||
      (!!route && !routeMatches(route, items, !!driver?.location)));

  // Keeps the driver's order for stops that are still there and appends new
  // ones, with fresh member data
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
      const synchronizedItems = [...kept, ...fresh.values()];

      // Only set hasChanged if component is already initialized
      if (
        isInitialized &&
        stopsKey(currentItems) !== stopsKey(synchronizedItems)
      ) {
        setHasChanged(true);
      }

      // Mark as initialized after first render
      if (!isInitialized) {
        setIsInitialized(true);
      }

      return synchronizedItems;
    });
  }, [members, driver?.id, isInitialized]);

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
          return reorderedItems;
        }

        return currentItems;
      });
    }
  };

  // Update route gives way to Start trip, and that to the locked note, each
  // taking the focused button away. A removed button fires no blur, so this
  // stays set and the next action (or the note) gets focus instead of <body>.
  const actions = useRef<HTMLDivElement>(null);
  const actionsFocused = useRef(false);
  useEffect(() => {
    const el = actions.current;
    if (!el) actionsFocused.current = false;
    if (!el || !actionsFocused.current) return;
    if (el.contains(document.activeElement)) return;
    (el.querySelector<HTMLElement>("button:not(:disabled)") ?? el).focus();
  });

  const handleRegenerate = async () => {
    if (canRegenerate) {
      setHasChanged(false);
      await createGroupRoute([driver!, ...items.map(stopLocation)]);
    }
  };

  // Nobody to pick up and nowhere to go yet: say how stops get here
  if (items.length === 0 && !locked && !canRegenerate) {
    return (
      <EmptyState
        title="No stops yet"
        action={groupId && <GroupCode code={groupId} />}
      >
        Pickups and drop-offs show up here as riders join with the group code.
      </EmptyState>
    );
  }

  return (
    <div className="w-full min-h-0 overflow-y-auto flex flex-col px-3 pb-3 gap-3 items-center">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={items}
          strategy={verticalListSortingStrategy}
          disabled={locked}
        >
          <div className="w-full flex flex-col gap-2 pt-1">
            {items.map((item) => (
              <SortableRouteItem key={item.id} item={item} />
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
        {locked ? (
          <p className="label text-center">
            The route is locked while the trip is in progress. Finish or cancel
            the trip to change it.
          </p>
        ) : canRegenerate ? (
          <Button
            text="Update route"
            Icon={RefreshIcon}
            className="px-5 py-2 text-base"
            onClick={handleRegenerate}
          />
        ) : (
          route && <StartTripButton />
        )}
      </div>
    </div>
  );
};

export default RouteList;

// Component for a single sortable route item
const SortableRouteItem = ({ item }: { item: RouteStop }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    // The member's color marks the stop, as on the map
    borderLeftColor: item.user.color,
    // The same color at 8%; color-mix takes hsl() as well as hex colors
    backgroundColor: `color-mix(in srgb, ${item.user.color} 8%, transparent)`,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-surface w-full flex items-center gap-2 py-2 pl-1 pr-2 rounded-lg border-l-4 ${
        isDragging ? "opacity-60 shadow-md" : ""
      }`}
    >
      {/* Space picks the stop up, the arrow keys move it, Space drops it */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={
          item.kind === "pickup"
            ? `Move the pickup of ${item.user.name}`
            : `Move the drop-off of ${item.user.name}`
        }
        className="cursor-grab rounded-lg p-1 bg-surface hover:bg-gray-100 transition-colors"
      >
        <DragIcon className="w-4 h-4 text-gray-600" />
      </button>
      <RouteItemContent item={item} />
    </div>
  );
};

// Component to render the content of a route item
const RouteItemContent = ({ item }: { item: RouteStop }) =>
  item.kind === "pickup" ? (
    <UserInfo user={item.user} />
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
