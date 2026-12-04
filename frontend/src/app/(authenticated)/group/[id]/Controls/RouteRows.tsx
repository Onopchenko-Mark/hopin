import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, EllipsisVerticalIcon as DragIcon, MapPin } from "lucide-react";
import UserInfo, { LocationButton } from "../MemberOverview/UserInfo";
import type { RouteStop } from "@/types/route";

// A trip stop outside the reorderable list: one done, or a next one the group
// no longer has. A stop with no member color (a deleted account, or nobody's
// stop) gets a neutral bar.
export const TripStopRow = ({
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

// A stop the driver can drag, in the member's color as on the map, with the
// trip's check-off when it is the next stop
export const SortableStopRow = ({
  stop,
  action,
}: {
  stop: RouteStop;
  action?: React.ReactNode;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: stop.id });
  const { user } = stop;
  // A pickup without a location is not on the route, so it is shown muted
  const offRoute = stop.kind === "pickup" && !user.location;

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        borderLeftColor: user.color,
        // color-mix takes hsl() as well as hex member colors
        backgroundColor: offRoute
          ? undefined
          : `color-mix(in srgb, ${user.color} 8%, transparent)`,
      }}
      className={`bg-surface w-full flex items-center gap-2 py-2 pl-1 pr-2 rounded-lg border-l-4 ${
        offRoute ? "border-dashed" : ""
      } ${isDragging ? "opacity-60 shadow-md" : ""}`}
    >
      {/* Space picks the stop up, the arrow keys move it and Space drops it.
          touch-none lets a finger drag the stop instead of scrolling. */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Move the ${stop.kind === "pickup" ? "pickup" : "drop-off"} of ${user.name}`}
        className="cursor-grab touch-none select-none rounded-lg p-1 bg-surface hover:bg-gray-100 transition-colors"
      >
        <DragIcon className="w-4 h-4 text-gray-600" />
      </button>
      <div className="flex-1 min-w-0">
        {stop.kind === "pickup" ? (
          <UserInfo
            user={user}
            subtitle="Pick up"
            noLocation="No location yet, not on the route"
          />
        ) : (
          <DropoffInfo stop={stop} />
        )}
      </div>
      {action}
    </div>
  );
};

const DropoffInfo = ({
  stop: { user, place },
}: {
  stop: Extract<RouteStop, { kind: "dropoff" }>;
}) => (
  <div className="w-full flex justify-between items-center rounded-md overflow-hidden gap-2">
    <div className="flex gap-3 items-center min-w-0 flex-1">
      {/* The outline keeps every member color visible in both themes */}
      <MapPin
        aria-hidden
        className="shrink-0 w-6 h-6 text-gray-900"
        fill={user.color}
        strokeWidth={1.5}
      />
      <div className="flex flex-col items-start min-w-0 flex-1">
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
    <div className="shrink-0">
      <LocationButton location={place.location} name={place.name} />
    </div>
  </div>
);
