"use client";
import { useState } from "react";
import { CarFront } from "lucide-react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import { tripApi } from "@/lib/apis/tripAPI";
import { setActiveTrip, useGroupStore } from "@/stores/GroupStore";
import { Group } from "@/types/user";

// Whether the stored route stops for a member other than the driver. A
// checkpoint id is "<userId>:pickup" or "<userId>:dropoff".
const hasOtherStops = ({ route, driver, members }: Group) =>
  !!route?.checkpoints.some(({ id }) => {
    const userId = id.match(/^(.+):(pickup|dropoff)$/)?.[1];
    return userId !== driver?.id && members.some((m) => m.id === userId);
  });

// For the driver once the route is up to date: the trip starts from it
export default function StartTripButton() {
  const group = useGroupStore((s) => s.group);
  const [starting, setStarting] = useState(false);

  if (!group) return null;
  if (!hasOtherStops(group)) {
    return (
      <p className="label text-center">
        A trip can start once the route has another member&apos;s stop.
      </p>
    );
  }

  const start = async () => {
    setStarting(true);
    try {
      setActiveTrip(await tripApi.start(group.id));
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
      text={starting ? "Starting..." : "Start trip"}
      Icon={CarFront}
      className="px-5 py-2 text-base"
      disabled={starting}
      onClick={start}
    />
  );
}
