import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import { focusMain } from "@/components/Dialog";
import { tripApi } from "@/lib/apis/tripAPI";
import { checkOffText } from "@/lib/tripStops";
import {
  resyncGroup,
  updateActiveTrip,
  useGroupStore,
} from "@/stores/GroupStore";
import { ApiError } from "@/utils/apiUtils";
import type { TripStop } from "@/types/trip";

type Role = "checkoff" | "undo";

// Makes the buttons that check off the trip's next stop and undo the last
// one done (doneCount stops are done). A pressed button usually goes away,
// so once the trip is saved focus moves to the button of the same kind, else
// the other kind, else <main>, unless the user moved focus meanwhile.
export default function useCheckOff(doneCount: number) {
  const groupId = useGroupStore((s) => s.group?.id);
  const [saving, setSaving] = useState(false);
  const checkoff = useRef<HTMLButtonElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const refocus = useRef<Role | null>(null);

  useEffect(() => {
    const want = refocus.current;
    if (saving || !want) return;
    refocus.current = null;
    const active = document.activeElement;
    if (
      active !== document.body &&
      active !== checkoff.current &&
      active !== undo.current
    ) {
      return;
    }
    const [same, other] = want === "undo" ? [undo, checkoff] : [checkoff, undo];
    const target = same.current ?? other.current;
    if (target) target.focus();
    else focusMain();
  }, [saving]);

  // A trip that changed meanwhile is refused and read again
  const save = async (doneStops: number, stopId?: string) => {
    if (!groupId) return;
    setSaving(true);
    try {
      updateActiveTrip(
        await tripApi.progress(groupId, {
          from: doneCount,
          doneStops,
          stopId: stopId ?? null,
        }),
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not update the trip.",
      );
      if (error instanceof ApiError && error.status === 409) resyncGroup();
    } finally {
      setSaving(false);
    }
  };

  const stopButton = (role: Role, stop: TripStop) => (
    <Button
      ref={role === "undo" ? undo : checkoff}
      text={role === "undo" ? "Undo" : checkOffText(stop)}
      variant="outline"
      className="shrink-0 px-3 py-1 text-sm"
      disabled={saving}
      onClick={(e) => {
        // A click that did not focus the button (Safari) leaves focus alone
        refocus.current =
          e.currentTarget === document.activeElement ? role : null;
        save(doneCount + (role === "undo" ? -1 : 1), stop.id);
      }}
    />
  );
  return stopButton;
}
