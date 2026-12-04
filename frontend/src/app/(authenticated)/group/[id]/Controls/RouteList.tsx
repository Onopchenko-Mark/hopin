import { useRef } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useGroupStore } from "@/stores/GroupStore";
import { stopAnnouncements } from "@/lib/routeStops";
import { tripStopLabel } from "@/lib/tripStops";
import EmptyState from "@/components/EmptyState";
import GroupCode from "@/components/GroupCode";
import { SortableStopRow, TripStopRow } from "./RouteRows";
import RouteActions from "./RouteActions";
import useCheckOff from "./useCheckOff";
import useRouteDraft from "./useRouteDraft";

// The driver's stops, which they reorder by dragging. The driver starts the
// route, so only their drop-off is listed. During a trip the stops done stay
// on top and locked, and the rest can still be reordered and rerouted.
const RouteList = () => {
  const joinCode = useGroupStore((s) => s.group?.joinCode);
  const draft = useRouteDraft();
  const { stops, done, next, remaining, toRoute, trip } = draft;
  const stopButton = useCheckOff(done.length);
  // Tells the first drag-over event after a pick-up from a real move
  const moved = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  if (stops.length === 0 && !trip && !draft.canUpdate) {
    return (
      <EmptyState
        title="No stops yet"
        action={joinCode && <GroupCode code={joinCode} />}
      >
        Pickups and drop-offs show up here as riders join with the group code.
      </EmptyState>
    );
  }

  const checkOff = next && stopButton("checkoff", next);
  const colorOf = (participantId: string | null) =>
    trip?.participants.find((p) => p.id === participantId)?.color;

  return (
    <div className="w-full min-h-0 flex flex-col">
      <div className="min-h-0 overflow-y-auto px-3 pb-3">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={({ active, over }) =>
            over && draft.move(String(active.id), String(over.id))
          }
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
                    key={`done:${stop.id ?? i}`}
                    label={tripStopLabel(stop, trip, true)}
                    color={colorOf(stop.participantId)}
                    done
                    action={i === done.length - 1 && stopButton("undo", stop)}
                  />
                ))}
              {/* The next stop is a member's who left, so the list lacks it */}
              {trip && next && !remaining.some((s) => s.id === next.id) && (
                <TripStopRow
                  label={tripStopLabel(next, trip)}
                  color={colorOf(next.participantId)}
                  action={checkOff}
                />
              )}
              {/* toRoute rather than remaining, because a pending pickup
                  whose rider went offline still shows as on the route */}
              {toRoute.map((stop) => (
                <SortableStopRow
                  key={stop.id}
                  stop={stop}
                  action={stop.id === next?.id && checkOff}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </div>
      <RouteActions
        canUpdate={draft.canUpdate}
        updating={draft.updating}
        update={draft.update}
        hasTrip={!!trip}
        hasRoute={!!draft.route}
      />
    </div>
  );
};

export default RouteList;
