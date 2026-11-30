"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import TripBreakdown from "@/components/trips/TripBreakdown";
import { formatDate } from "@/components/trips/TripParts";
import { loadTrip, updateShare, useTripStore } from "@/stores/TripStore";
import { useUserStore } from "@/stores/UserStore";
import { Participant, ShareStatus } from "@/types/trip";

const small = "px-3 py-1 text-sm";

export default function TripPage() {
  const { id } = useParams<{ id: string }>();
  const trip = useTripStore((s) => (s.trip?.id === id ? s.trip : undefined));
  const userId = useUserStore((s) => s.user?.id);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    loadTrip(id).catch((e) =>
      setError(e instanceof Error ? e.message : "Could not load this trip."),
    );
  }, [id]);

  const driver = trip?.participants.find((p) => p.isDriver);
  const isDriver = !!userId && driver?.userId === userId;

  const change = async (p: Participant, status: ShareStatus) => {
    setBusy(p.id);
    try {
      await updateShare(id, p.id, status);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update share.");
    } finally {
      setBusy(null);
    }
  };

  // The rider marks their share paid and may undo that; the driver confirms
  // a marked share, which is final, or declines it back to unpaid
  const actions = (p: Participant) => {
    const status = p.share?.status;
    const disabled = busy === p.id;
    if (p.userId === userId && status === "unpaid") {
      return (
        <Button
          text="Mark paid"
          className={small}
          disabled={disabled}
          onClick={() => change(p, "marked_paid")}
        />
      );
    }
    if (p.userId === userId && status === "marked_paid") {
      return (
        <Button
          text="Undo"
          variant="outline"
          className={small}
          disabled={disabled}
          onClick={() => change(p, "unpaid")}
        />
      );
    }
    if (isDriver && status === "marked_paid") {
      return (
        <>
          <Button
            text="Confirm"
            className={small}
            disabled={disabled}
            aria-label={`Confirm ${p.name}'s payment`}
            onClick={() => change(p, "confirmed")}
          />
          <Button
            text="Decline"
            variant="outline"
            className={small}
            disabled={disabled}
            aria-label={`Decline ${p.name}'s payment`}
            onClick={() => change(p, "unpaid")}
          />
        </>
      );
    }
    return null;
  };

  return (
    <div className="container mx-auto p-4 min-h-screen bg-gray-50">
      <div className="max-w-3xl mx-auto flex flex-col gap-4">
        <Link
          href="/account/trips"
          className="flex items-center gap-1 self-start text-orange-700 hover:underline"
        >
          <ChevronLeft aria-hidden className="w-4 h-4" />
          All trips
        </Link>
        {error ? (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        ) : !trip ? (
          <p className="text-gray-600">Loading...</p>
        ) : (
          <div className="flex flex-col gap-6 p-4 md:p-6 bg-white rounded-lg shadow-md">
            <div className="flex flex-col gap-1">
              <h1 className="text-3xl font-bold tracking-normal text-gray-900">
                Trip of {formatDate(trip.finishedAt ?? trip.startedAt)}
              </h1>
              <p className="text-gray-700">
                {isDriver ? "You drove" : `Driven by ${driver?.name}`}
              </p>
            </div>
            {trip.status === "finished" ? (
              <TripBreakdown trip={trip} actions={actions} />
            ) : (
              <p className="text-gray-700">
                This trip is in progress. What everyone owes shows here once the
                driver finishes it.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
