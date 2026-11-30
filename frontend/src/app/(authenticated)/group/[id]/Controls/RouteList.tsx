import { useEffect, useState } from "react";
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
import { RouteStop } from "@/types/route";
import Button from "@/components/buttons/Button";
import { routeStops, stopLocation } from "@/lib/routeStops";

// What makes the driver's route out of date: the stops and where drop-offs are
const stopsKey = (stops: RouteStop[]) =>
  JSON.stringify(
    stops.map((s) => [s.id, s.kind === "dropoff" ? s.place.id : null]),
  );

// Main component for the reorderable route list. The driver starts the route
// and is not in the list, but their drop-off is.
const RouteList = () => {
  const members = useGroupStore((s) => s.group?.members);
  const driver = useGroupStore((s) => s.group?.driver);
  const [items, setItems] = useState<RouteStop[]>([]);
  const [hasChanged, setHasChanged] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const isRouteUpToDate = useGroupStore((s) => s.isRouteUpToDate);

  // Only show regenerate button after initialization and when there are actual changes
  const canRegenerate = isInitialized && (hasChanged || !isRouteUpToDate);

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

  const handleRegenerate = async () => {
    if (canRegenerate) {
      setHasChanged(false);
      await createGroupRoute([driver!, ...items.map(stopLocation)]);
    }
  };

  return (
    <div className="w-full h-full flex flex-col p-2 gap-4 items-center">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={items} strategy={verticalListSortingStrategy}>
          <div className="w-full flex flex-col gap-4 p-2">
            {items.map((item) => (
              <SortableRouteItem key={item.id} item={item} />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {canRegenerate && (
        <Button
          text="Regenerate Route"
          Icon={RefreshIcon}
          onClick={handleRegenerate}
        />
      )}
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
    outlineColor: item.user.color, // Use the member's color for outline
    backgroundColor: `${item.user.color}1A`, // Same hex color with 10% opacity (1A in hex = ~10% alpha)
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-white w-full flex items-center gap-3 p-3 rounded-lg shadow-xs outline-3 ${
        isDragging ? "opacity-50 shadow-lg" : "hover:shadow-md"
      } transition-shadow`}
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
        className="cursor-grab rounded-lg p-1 bg-white hover:bg-gray-100 transition-colors"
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
          <MapPin className="w-6 h-6" style={{ color: user.color }} />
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
