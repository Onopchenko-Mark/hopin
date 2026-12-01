import type { ActiveTrip, TripStop } from "@/types/trip";

// "Pick up Ben", "Drop off Ben at Airport" or the stop's own name; once done
// "Picked up Ben", "Dropped off Ben at Airport"
export const tripStopLabel = (
  stop: TripStop,
  trip: ActiveTrip,
  done = false,
) => {
  const name = trip.participants.find((p) => p.id === stop.participantId)?.name;
  if (stop.kind === "pickup") return `${done ? "Picked" : "Pick"} up ${name}`;
  if (stop.kind === "dropoff") {
    const at = stop.name ? ` at ${stop.name}` : "";
    return `${done ? "Dropped" : "Drop"} off ${name}${at}`;
  }
  return stop.name || "Stop";
};

// What the driver taps to check a stop off
export const checkOffText = (stop: TripStop) =>
  stop.kind === "pickup"
    ? "Picked up"
    : stop.kind === "dropoff"
      ? "Dropped off"
      : "Arrived";
