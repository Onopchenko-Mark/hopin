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

// Bumped each time the list starts over: a page asked for before that
// belongs to an older list and is dropped
let listGen = 0;

// The first page, or with more the page after those loaded. Resolves to
// false when a newer first page made this one stale.
export const loadTrips = async (more = false) => {
  const gen = more ? listGen : ++listGen;
  const page = await tripApi.list(
    more ? useTripStore.getState().nextCursor : null,
  );
  if (gen !== listGen) return false;
  // Read after the wait, so changes made meanwhile are kept
  const { trips } = useTripStore.getState();
  useTripStore.setState({
    trips: more ? [...(trips ?? []), ...page.trips] : page.trips,
    nextCursor: page.nextCursor,
  });
  return true;
};

// The trip whose detail was last asked for; a response for any other is stale
let wanted: string | null = null;

const fetchTrip = async (tripId: string) => {
  const trip = await tripApi.get(tripId);
  if (wanted === tripId) useTripStore.setState({ trip });
};

export const loadTrip = (tripId: string) => {
  wanted = tripId;
  return fetchTrip(tripId);
};

// Reloads a trip in the background; the answer lands only if it is still
// the one wanted
const reloadTrip = (tripId: string) => fetchTrip(tripId).catch(() => {});

// A trip finished: the list, if loaded, starts over to include it, and the
// trip, if wanted, gets its costs
export const tripFinished = (tripId: string) => {
  if (useTripStore.getState().trips) loadTrips().catch(() => {});
  if (wanted === tripId) reloadTrip(tripId);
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
