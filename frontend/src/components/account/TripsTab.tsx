"use client";

import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ChevronRight } from "lucide-react";
import Button from "@/components/buttons/Button";
import { ShareStatusBadge, formatKm } from "@/components/trips/TripParts";
import { formatDate } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { loadTrips, useTripStore } from "@/stores/TripStore";
import { ShareStatus, TripListItem } from "@/types/trip";
import EmptyState from "@/components/EmptyState";
import { useGroupStore } from "@/stores/GroupStore";
import { openAccount } from "@/lib/accountModal";

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Could not load your trips.";

// Riders' shares from the driver's side, by status: the ones a rider marked
// paid come first, as they wait for the driver to confirm them
const DriverSummary = ({ trip }: { trip: TripListItem }) => {
  const count = (status: ShareStatus) =>
    trip.shares.filter((s) => s.status === status).length;
  const [marked, unpaid, paid] = [
    count("marked_paid"),
    count("unpaid"),
    count("confirmed"),
  ];
  if (trip.shares.length === 0) {
    return <span className="text-gray-600">Nobody owes anything</span>;
  }
  if (paid === trip.shares.length) {
    return <span className="text-gray-700">All paid</span>;
  }
  const rest = [unpaid > 0 && `${unpaid} unpaid`, paid > 0 && `${paid} paid`]
    .filter(Boolean)
    .join(", ");
  return (
    <span className="text-gray-700">
      {marked > 0 && (
        <strong className="text-amber-900">
          {marked} awaiting your confirmation
        </strong>
      )}
      {marked > 0 && rest && ", "}
      {rest}
    </span>
  );
};

// The trip whose detail "All trips" leaves, so its row gets focus back and
// the pages loaded before stay
let returningFrom: string | null = null;
export const backToTrips = (id: string) => {
  returningFrom = id;
  openAccount("trips");
};

const TripRow = ({ trip }: { trip: TripListItem }) => (
  <li>
    <button
      type="button"
      data-trip={trip.id}
      onClick={() => openAccount("trips", trip.id)}
      className="w-full flex items-center gap-4 p-4 text-left rounded-xl bg-surface ring-1 ring-gray-200 hover:ring-orange-500 transition-shadow"
    >
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="font-semibold text-gray-800">
            {formatDate(trip.finishedAt)}
          </span>
          <span className="text-sm text-gray-700">
            {formatKm(trip.totalMeters)}, total {formatCents(trip.totalCents)}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
          <span className="text-gray-700">
            {trip.isDriver ? "You drove" : `Driven by ${trip.driver.name}`}
          </span>
          {trip.isDriver ? (
            <DriverSummary trip={trip} />
          ) : trip.myShare ? (
            <span className="flex items-center gap-2">
              Your share{" "}
              <strong>{formatCents(trip.myShare.amountCents)}</strong>
              <ShareStatusBadge status={trip.myShare.status} />
            </span>
          ) : (
            <span className="text-gray-600">You owe nothing</span>
          )}
        </div>
      </div>
      <ChevronRight aria-hidden className="w-5 h-5 shrink-0 text-gray-500" />
    </button>
  </li>
);

export default function TripsPage() {
  const trips = useTripStore((s) => s.trips);
  const nextCursor = useTripStore((s) => s.nextCursor);
  const groupId = useGroupStore((s) => s.group?.id);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // A row to focus once the list shows it: the trip just left, or the first
  // one "Load more" brought (the button is disabled meanwhile, and gone
  // after the last page, so focus is lost)
  const focusTrip = useRef(returningFrom);
  // Back from a trip with the list still loaded (sockets kept it current):
  // its pages stay instead of starting over at the first. Decided at render,
  // as a second effect run in StrictMode finds returningFrom cleared.
  const keepList = useRef(
    returningFrom !== null && useTripStore.getState().trips !== undefined,
  );

  useEffect(() => {
    returningFrom = null;
    if (keepList.current) return;
    loadTrips().catch((e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    const id = focusTrip.current;
    if (!id || !list.current) return;
    // Compared, not put in a selector: the id may come from the URL
    const row = Array.from(
      list.current.querySelectorAll<HTMLElement>("[data-trip]"),
    ).find((el) => el.dataset.trip === id);
    if (!row) return;
    row.focus();
    focusTrip.current = null;
  });

  const more = async () => {
    const shown = trips?.length ?? 0;
    setLoadingMore(true);
    try {
      // A page dropped because the list started over brings no new row
      if (await loadTrips(true)) {
        focusTrip.current = useTripStore.getState().trips?.[shown]?.id ?? null;
      }
    } catch (e) {
      // A toast keeps the loaded trips and the button, so it can be retried
      toast.error(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="max-w-2xl flex flex-col gap-4 pt-2">
      {error ? (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      ) : !trips ? (
        <p className="text-gray-600">Loading...</p>
      ) : trips.length === 0 ? (
        <div>
          <EmptyState
            title="No trips yet"
            Heading="h3"
            action={
              <Button
                text={groupId ? "Back to your group" : "Start or join a group"}
                href={groupId ? `/group/${groupId}` : "/home"}
                className="px-5 py-2 text-base"
              />
            }
          >
            Rides you finish show up here, with each person&apos;s share of the
            fuel.
          </EmptyState>
        </div>
      ) : (
        <ul ref={list} className="flex flex-col gap-3">
          {trips.map((trip) => (
            <TripRow key={trip.id} trip={trip} />
          ))}
        </ul>
      )}
      {nextCursor && !error && (
        <Button
          text={loadingMore ? "Loading..." : "Load more"}
          variant="outline"
          onClick={more}
          disabled={loadingMore}
          className="self-center"
        />
      )}
    </div>
  );
}
