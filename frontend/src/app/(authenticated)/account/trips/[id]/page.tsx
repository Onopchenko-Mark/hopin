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
import { shareActions } from "@/lib/shares";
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

  const actions = (p: Participant) =>
    shareActions(p, userId, isDriver).map((a) => (
      <Button
        key={a.status}
        text={a.label}
        variant={a.variant}
        className={small}
        disabled={busy === p.id}
        aria-label={a.ariaLabel}
        onClick={() => change(p, a.status)}
      />
    ));
  const mine = trip?.participants.some((p) => p.userId === userId && p.share);
  const sharesNote = isDriver
    ? "Confirm a share once you have the money, however it was paid. A rider marking it paid is only a heads-up. Undo a confirmation made by mistake."
    : mine
      ? `Pay ${driver?.name} directly, in cash or however you agree. Marking your share paid is optional: it lets the driver know. It is paid once the driver confirms it.`
      : undefined;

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
              <TripBreakdown
                trip={trip}
                actions={actions}
                sharesNote={sharesNote}
              />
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
