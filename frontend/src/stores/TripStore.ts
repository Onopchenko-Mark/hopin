import { create } from "zustand";
import { tripApi } from "@/lib/apis/tripAPI";
import { Participant, ShareStatus, Trip, TripListItem } from "@/types/trip";

// The user's finished trips and the one whose detail is open. Socket events
// keep both current, and a socket (re)connect re-reads them.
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

// Reloads the open trip in the background, unless another one is opened
// before the answer comes
const reloadTrip = (tripId: string) =>
  tripApi
    .get(tripId)
    .then((fresh) => {
      if (useTripStore.getState().trip?.id === tripId) {
        useTripStore.setState({ trip: fresh });
      }
    })
    .catch(() => {});

// A trip finished: the list, if loaded, starts over to include it, and the
// trip, if open, gets its costs
export const tripFinished = (tripId: string) => {
  const { trips, trip } = useTripStore.getState();
  if (trips) loadTrips().catch(() => {});
  if (trip?.id === tripId) reloadTrip(tripId);
};

// Events sent while the socket was down are lost, so a (re)connect re-reads
// what is loaded: the list's first page and the open trip
export const resyncTrips = () => {
  const { trips, trip } = useTripStore.getState();
  if (trips) loadTrips().catch(() => {});
  if (trip) reloadTrip(trip.id);
};

// SHARE_UPDATED events applied per participant, so that a slower answer to
// this device's own change cannot undo a newer one
const shareEvents = new Map<string, number>();

// A share changed (here or on another device): updates it wherever it shows
export const applyShare = (tripId: string, participant: Participant) => {
  shareEvents.set(participant.id, (shareEvents.get(participant.id) ?? 0) + 1);
  writeShare(tripId, participant);
};

const writeShare = (tripId: string, participant: Participant) => {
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

// The change's own event, which the server sends before it answers, already
// applied it unless the socket is down. Any event meanwhile means the answer
// may be older than what shows.
export const updateShare = async (
  tripId: string,
  participantId: string,
  status: ShareStatus,
) => {
  const seen = shareEvents.get(participantId) ?? 0;
  const participant = await tripApi.updateShare(tripId, participantId, status);
  if ((shareEvents.get(participantId) ?? 0) === seen) {
    writeShare(tripId, participant);
  }
};
