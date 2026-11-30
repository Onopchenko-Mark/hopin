import { create } from "zustand";
import { tripApi } from "@/lib/apis/tripAPI";
import { Participant, ShareStatus, Trip, TripListItem } from "@/types/trip";

// The user's finished trips and the one whose detail is open. Socket events
// keep both current.
interface TripState {
  // Undefined until the first page is loaded
  trips?: TripListItem[];
  nextCursor: string | null;
  trip?: Trip;
}

export const useTripStore = create<TripState>()(() => ({ nextCursor: null }));

// The first page, or with more the page after those loaded
export const loadTrips = async (more = false) => {
  const { trips, nextCursor } = useTripStore.getState();
  const page = await tripApi.list(more ? nextCursor : null);
  useTripStore.setState({
    trips: more ? [...(trips ?? []), ...page.trips] : page.trips,
    nextCursor: page.nextCursor,
  });
};

export const loadTrip = async (tripId: string) => {
  useTripStore.setState({ trip: await tripApi.get(tripId) });
};

// A trip finished: the list, if loaded, starts over to include it, and the
// trip, if open, gets its costs
export const tripFinished = (tripId: string) => {
  const { trips, trip } = useTripStore.getState();
  if (trips) loadTrips().catch(() => {});
  if (trip?.id === tripId) loadTrip(tripId).catch(() => {});
};

// A share changed (here or on another device): updates it wherever it shows
export const applyShare = (tripId: string, participant: Participant) => {
  const { share } = participant;
  if (!share) return;
  const { trips, trip } = useTripStore.getState();
  useTripStore.setState({
    trips: trips?.map((item) =>
      item.id !== tripId
        ? item
        : {
            ...item,
            myShare:
              item.myShare?.participantId === participant.id
                ? { ...item.myShare, ...share }
                : item.myShare,
            shares: item.shares.map((s) =>
              s.participantId === participant.id ? { ...s, ...share } : s,
            ),
          },
    ),
    trip:
      trip?.id === tripId
        ? {
            ...trip,
            participants: trip.participants.map((p) =>
              p.id === participant.id ? participant : p,
            ),
          }
        : trip,
  });
};

export const updateShare = async (
  tripId: string,
  participantId: string,
  status: ShareStatus,
) =>
  applyShare(tripId, await tripApi.updateShare(tripId, participantId, status));
