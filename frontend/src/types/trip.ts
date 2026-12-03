import { Coordinates } from "./location";

// Trips as the API returns them. Money is in integer cents CAD.

export type ShareStatus = "unpaid" | "marked_paid" | "confirmed";

// The driver, or a member who had a stop on the route when the trip started.
// A deleted account has userId null and the name "Deleted user".
export type Participant = {
  id: string;
  isDriver: boolean;
  // Did not come: aboard nowhere and owes nothing
  removed: boolean;
  userId: string | null;
  name: string;
  avatar: string | null;
  color: string | null;
  // Set when the trip finishes, for riders who owe at least a cent
  share: { amountCents: number; status: ShareStatus } | null;
};

// A share changed: sent to its rider and the trip's driver
export type ShareUpdate = {
  tripId: string;
  finishedAt: string;
  share: Participant;
};

// A stop of a trip. id is the route checkpoint's; kind and participantId
// are null for a stop that is nobody's. A pickup has no name: it is the
// participant's. Trips started before ids were kept lack them.
export type TripStop = {
  id?: string;
  participantId: string | null;
  kind: "pickup" | "dropoff" | null;
  name: string | null;
};

// What the group's members see of the trip in progress. The driver checks
// off its stops in order: doneStops is how many, from the first.
export type ActiveTrip = {
  id: string;
  startedAt: string;
  stops: TripStop[];
  doneStops: number;
  // Grows with each change, so that an older update can be told apart
  revision: number;
  // Where the last stop done is, or without one the trip's start if the
  // route started at the driver: a new route measures the drive from there.
  // Only the driver gets it.
  resumeFrom?: Coordinates | null;
  participants: Participant[];
};

export type Extra = { label: string; amountCents: number };

// aboard: the participant ids that share the leg's cost
export type Leg = {
  from: string;
  to: string;
  meters: number;
  costCents?: number;
  aboard?: string[];
};

// The totals and legs' costs are null and missing until the trip finishes
export type Trip = {
  id: string;
  groupId: string | null;
  status: "in_progress" | "finished";
  startedAt: string;
  finishedAt: string | null;
  // The driver first, then in route order
  participants: Participant[];
  totalMeters: number;
  gasPrice: number | null;
  fuelEfficiency: number | null;
  extras: Extra[] | null;
  legs: Leg[];
  computedTotalCents: number | null;
  // The driver's override, else the computed total
  totalCents: number | null;
  // What the driver covers: the total less the riders' shares
  driverCents: number | null;
};

// What finishing a trip, or previewing it, sends
export type FinishTripBody = {
  gasPrice: number; // CAD per litre
  fuelEfficiency: number; // L/100km
  extras: Extra[];
  removeParticipantIds: string[];
  overrideTotalCents: number | null;
};

export type TripPreview = {
  legs: Required<Leg>[];
  extras: Extra[];
  computedTotalCents: number;
  totalCents: number;
  shares: { participantId: string; amountCents: number }[];
  driverCents: number;
};

export type TripDefaults = {
  gasPrice: number | null;
  fuelEfficiency: number | null;
};

// A finished trip in the caller's list
export type TripListItem = {
  id: string;
  groupId: string | null;
  startedAt: string;
  finishedAt: string;
  totalMeters: number;
  totalCents: number;
  isDriver: boolean;
  driver: { userId: string | null; name: string };
  myShare: {
    participantId: string;
    amountCents: number;
    status: ShareStatus;
  } | null;
  shares: {
    participantId: string;
    userId: string | null;
    name: string;
    amountCents: number;
    status: ShareStatus;
  }[];
};
