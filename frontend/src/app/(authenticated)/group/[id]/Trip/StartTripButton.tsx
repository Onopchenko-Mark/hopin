"use client";
import { useState } from "react";
import { CarFront } from "lucide-react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import { focusMain } from "@/components/Dialog";
import { tripApi } from "@/lib/apis/tripAPI";
import { setActiveTrip, useGroupStore } from "@/stores/GroupStore";

// Starts the trip from the route once it is up to date, even with nobody else
// on it yet
export default function StartTripButton({
  ref,
}: {
  ref?: React.Ref<HTMLButtonElement>;
}) {
  const groupId = useGroupStore((s) => s.group?.id);
  const [starting, setStarting] = useState(false);

  if (!groupId) return null;

  const start = async () => {
    setStarting(true);
    try {
      setActiveTrip(await tripApi.start(groupId));
      // The button goes away with the trip
      focusMain();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not start the trip.",
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <Button
      ref={ref}
      text={starting ? "Starting..." : "Start trip"}
      Icon={CarFront}
      className="px-5 py-2 text-base"
      disabled={starting}
      onClick={start}
    />
  );
}
