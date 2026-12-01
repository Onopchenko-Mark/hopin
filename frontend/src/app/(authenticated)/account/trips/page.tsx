"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import Button from "@/components/buttons/Button";
import {
  ShareStatusBadge,
  formatDate,
  formatKm,
} from "@/components/trips/TripParts";
import { formatCents } from "@/lib/money";
import { loadTrips, useTripStore } from "@/stores/TripStore";
import { TripListItem } from "@/types/trip";
import EmptyState from "@/components/EmptyState";
import { useGroupStore } from "@/stores/GroupStore";

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Could not load your trips.";

// Riders' shares from the driver's side: how many are paid, and how many
// riders say they paid
const DriverSummary = ({ trip }: { trip: TripListItem }) => {
  const confirmed = trip.shares.filter((s) => s.status === "confirmed").length;
  const marked = trip.shares.filter((s) => s.status === "marked_paid").length;
  if (trip.shares.length === 0) {
    return <span className="text-gray-600">Nobody owes anything</span>;
  }
  return (
    <span className="text-gray-700">
      {confirmed} of {trip.shares.length} paid
      {marked > 0 && (
        <strong className="text-amber-900">
          , {marked} marked paid by {marked === 1 ? "a rider" : "riders"}
        </strong>
      )}
    </span>
  );
};

const TripRow = ({ trip }: { trip: TripListItem }) => (
  <li>
    <Link
      href={`/account/trips/${trip.id}`}
      className="flex items-center gap-4 p-4 rounded-xl bg-surface shadow-xs hover:shadow-md transition-shadow"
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
    </Link>
  </li>
);

export default function TripsPage() {
  const trips = useTripStore((s) => s.trips);
  const nextCursor = useTripStore((s) => s.nextCursor);
  const groupId = useGroupStore((s) => s.group?.id);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    loadTrips().catch((e) => setError(errorMessage(e)));
  }, []);

  const more = async () => {
    setLoadingMore(true);
    try {
      await loadTrips(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="max-w-2xl flex flex-col gap-4">
      <h1 className="text-3xl font-semibold tracking-tight text-gray-900">
        Trips
      </h1>
      {error ? (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      ) : !trips ? (
        <p className="text-gray-600">Loading...</p>
      ) : trips.length === 0 ? (
        <div className="bg-surface rounded-xl shadow-xs">
          <EmptyState
            title="No trips yet"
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
        <ul className="flex flex-col gap-3">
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
