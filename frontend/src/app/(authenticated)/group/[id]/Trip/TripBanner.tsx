"use client";
import { useState } from "react";
import { CarFront } from "lucide-react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import { focusMain } from "@/components/Dialog";
import { MemberChip } from "@/components/trips/TripParts";
import { tripApi } from "@/lib/apis/tripAPI";
import { confirmDialog } from "@/lib/confirm";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { ActiveTrip } from "@/types/trip";
import { tripStopLabel } from "@/lib/tripStops";
import FinishTripDialog from "./FinishTripDialog";

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

// Shows every member the trip in progress and who is on it. Its driver also
// gets to finish or cancel it. The finish dialog follows the trip as it
// changes, and stays open after it ends, to show the result.
export default function TripBanner() {
  const groupId = useGroupStore((s) => s.group?.id);
  const trip = useGroupStore((s) => s.group?.activeTrip);
  const userId = useUserStore((s) => s.user?.id);
  const [finishing, setFinishing] = useState<ActiveTrip | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const driver = trip?.participants.find((p) => p.isDriver);
  const isDriver = !!userId && driver?.userId === userId;
  const riders = trip?.participants.filter((p) => !p.isDriver) ?? [];
  const next = trip?.stops[trip.doneStops];
  // The dialog's copy of the trip, kept once the trip has ended
  if (finishing && trip?.id === finishing.id && trip !== finishing) {
    setFinishing(trip);
  }

  const cancel = async () => {
    if (!trip || !groupId) return;
    const ok = await confirmDialog({
      title: "Cancel this trip?",
      message: "Nothing will be recorded, and nobody owes anything for it.",
      confirmText: "Cancel trip",
      cancelText: "Keep trip",
      danger: true,
    });
    if (!ok) return;
    setCancelling(true);
    try {
      // The trip_cancelled event ends the trip in the group
      await tripApi.cancel(groupId);
      // The banner and its focused button go away with the trip
      focusMain();
    } catch (error) {
      toast.error(errorMessage(error, "Could not cancel the trip."));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <>
      {trip && (
        <section
          aria-labelledby="trip-banner-title"
          className="w-full flex flex-col gap-2 p-3 bg-surface rounded-xl shadow-md border-l-4 border-green-700"
        >
          <h2
            id="trip-banner-title"
            className="flex items-center gap-2 text-base font-semibold text-green-800"
          >
            <CarFront aria-hidden className="w-5 h-5" />
            Trip in progress
          </h2>
          <div className="flex flex-wrap items-center gap-1 text-sm text-gray-700">
            {driver && (
              <MemberChip
                name={`${isDriver ? "You" : driver.name} (driver)`}
                color={driver.color}
              />
            )}
            {riders.map((p) => (
              <MemberChip
                key={p.id}
                name={p.userId === userId ? "You" : p.name}
                color={p.color}
              />
            ))}
          </div>
          {trip.stops.length > 0 && (
            <p className="label">
              {trip.doneStops} of {trip.stops.length} stops done
              {next && `. Next: ${tripStopLabel(next, trip)}`}
            </p>
          )}
          {isDriver && (
            <div className="flex flex-wrap gap-2">
              <Button
                text="Finish trip"
                className="px-4 py-2 text-base"
                onClick={() => setFinishing(trip)}
              />
              <Button
                text="Cancel trip"
                variant="outline"
                className="px-4 py-2 text-base"
                disabled={cancelling}
                onClick={cancel}
              />
            </div>
          )}
        </section>
      )}
      {finishing && groupId && (
        <FinishTripDialog
          groupId={groupId}
          trip={finishing}
          onClose={() => setFinishing(null)}
        />
      )}
    </>
  );
}
