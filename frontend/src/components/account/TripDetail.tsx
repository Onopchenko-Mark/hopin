"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import TripBreakdown from "@/components/trips/TripBreakdown";
import { formatDate } from "@/components/trips/TripParts";
import { loadTrip, updateShare, useTripStore } from "@/stores/TripStore";
import { useUserStore } from "@/stores/UserStore";
import { shareActions } from "@/lib/shares";
import { backToTrips } from "./TripsTab";
import { Participant, ShareStatus } from "@/types/trip";

const small = "px-3 py-1 text-sm";

export default function TripDetail({ id }: { id: string }) {
  const trip = useTripStore((s) => (s.trip?.id === id ? s.trip : undefined));
  const userId = useUserStore((s) => s.user?.id);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // The participant whose share just changed: the button pressed was
  // disabled meanwhile and may be replaced, so focus goes to their first one
  const refocus = useRef<string | null>(null);

  // The row clicked to get here is gone, so focus starts on the way back
  useEffect(() => {
    back.current?.focus();
  }, []);

  useEffect(() => {
    const share = refocus.current;
    if (busy || !share) return;
    Array.from(
      root.current?.querySelectorAll<HTMLElement>("[data-share]") ?? [],
    )
      .find((el) => el.dataset.share === share)
      ?.focus();
    refocus.current = null;
  });

  useEffect(() => {
    // A failure for a trip already left must not show on this one
    let live = true;
    setError(null);
    loadTrip(id).catch((e) => {
      if (live) {
        setError(e instanceof Error ? e.message : "Could not load this trip.");
      }
    });
    return () => {
      live = false;
    };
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
      refocus.current = p.id;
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
        data-share={p.id}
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
    <div ref={root} className="max-w-3xl flex flex-col gap-4 pt-2">
      <button
        ref={back}
        type="button"
        onClick={() => backToTrips(id)}
        className="flex items-center gap-1 self-start text-orange-700 hover:underline"
      >
        <ChevronLeft aria-hidden className="w-4 h-4" />
        All trips
      </button>
      {error ? (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      ) : !trip ? (
        <p className="text-gray-600">Loading...</p>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-xl font-semibold tracking-tight text-gray-900">
              Trip of {formatDate(trip.finishedAt ?? trip.startedAt)}
            </h3>
            <p className="text-gray-700">
              {isDriver ? "You drove" : `Driven by ${driver?.name}`}
            </p>
          </div>
          {trip.status === "finished" ? (
            <TripBreakdown
              trip={trip}
              Heading="h4"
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
  );
}
