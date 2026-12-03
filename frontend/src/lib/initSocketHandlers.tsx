import { Socket } from "socket.io-client";
import {
  useGroupStore,
  updateGroupMember,
  removeGroupMember,
  addGroupMember,
  updateDriverHeading,
  resyncGroup,
  setGroupOwner,
  setJoinCode,
  setActiveTrip,
  updateActiveTrip,
  endActiveTrip,
  lastEndingTrip,
  MemberUpdate,
  noteGroupEvent,
} from "@/stores/GroupStore";
import { applyShare, resyncTrips, tripFinished } from "@/stores/TripStore";
import { ActiveTrip, ShareUpdate } from "@/types/trip";
import { shareNotice } from "@/lib/shares";
import { openAccount } from "@/lib/accountModal";
import { useUserStore } from "@/stores/UserStore";
import { userApi } from "@/lib/apis/userAPI";
import toast from "react-hot-toast";
import { User } from "@/types/user";
import { SocketEvents } from "@/lib/socketEvents";
import { Route } from "@/types/route";

// The driver starts and ends the trip themselves and needs no notice of it.
// An ending trip is still the group's until its event arrives: the driver's
// own finish and cancel leave it to the event too, and stopping driving or
// leaving records it first (lastEndingTrip), so this holds whichever of the
// response and the event comes first.
const drives = (trip?: ActiveTrip | null) =>
  trip?.participants.some(
    (p) => p.isDriver && p.userId === useUserStore.getState().user?.id,
  );
const droveTrip = (tripId: string) =>
  [useGroupStore.getState().group?.activeTrip, lastEndingTrip()].some(
    (trip) => trip?.id === tripId && drives(trip),
  );

// A notice that opens the trip, shown wherever the user is in the app
const tripToast = (message: string, tripId: string) =>
  toast(
    (t) => (
      <span>
        {message}{" "}
        <button
          type="button"
          onClick={() => {
            toast.dismiss(t.id);
            openAccount("trips", tripId);
          }}
          className="font-semibold text-orange-700 underline"
        >
          View trip
        </button>
      </span>
    ),
    { duration: 10_000 },
  );

const ownFields = ["name", "avatar", "isSupporter"];

export const initSocketHandlers = (socket: Socket) => {
  // Handles an event that changes the group, which a read of the group in
  // flight then knows it may be older than
  const onGroup = <T,>(event: string, handler: (payload: T) => void) =>
    socket.on(event, (payload: T) => {
      noteGroupEvent();
      handler(payload);
    });

  // The server puts the socket in its group room. Events sent while it was
  // disconnected are lost, so re-read the group and any loaded trips on
  // every (re)connect.
  socket.on("connect", () => {
    resyncGroup();
    resyncTrips();
  });

  // This user created or joined a group in another tab. The tab that did it
  // already has the group from its response. A read in flight, such as the
  // page's first, may predate it, so it counts as a group event.
  onGroup(SocketEvents.GROUP_JOINED, ({ groupId }: { groupId: string }) => {
    if (useGroupStore.getState().group?.id !== groupId) resyncGroup();
  });

  onGroup(SocketEvents.NEW_MEMBER, ({ user }: { user: User }) => {
    addGroupMember(user);
    toast(`${user.name} joined the group`);
  });

  onGroup(
    SocketEvents.MEMBER_LEFT,
    ({
      userId,
      username,
      removed,
    }: {
      userId: string;
      username: string;
      // The owner took them out
      removed?: boolean;
    }) => {
      // This user left from another tab, or the owner removed them; the
      // group page then goes home
      if (userId === useUserStore.getState().user?.id) {
        const { group, setGroup } = useGroupStore.getState();
        if (removed && group) {
          const owner = group.owner?.name;
          toast(`You were removed from ${owner ? `${owner}'s` : "the"} group`);
        }
        setGroup(undefined);
        return;
      }
      removeGroupMember(userId);
      toast(
        removed
          ? `${username} was removed from the group.`
          : `${username} left the group.`,
      );
    },
  );

  onGroup(
    SocketEvents.JOIN_CODE_CHANGED,
    ({ joinCode }: { joinCode: string }) => setJoinCode(joinCode),
  );

  onGroup(SocketEvents.GROUP_DELETED, ({ userId }: { userId?: string }) => {
    if (!useGroupStore.getState().group) return;
    useGroupStore.getState().setGroup(undefined);
    // Not to the user whose leaving deleted it, in any of their tabs
    if (userId && userId === useUserStore.getState().user?.id) return;
    toast("Group has been deleted");
  });

  onGroup(SocketEvents.OWNER_CHANGED, ({ owner }: { owner: User }) =>
    setGroupOwner(owner),
  );

  onGroup(
    SocketEvents.DRIVER_CHANGED,
    ({ driver }: { driver: User | null }) => {
      useGroupStore.setState((state) => ({
        group: state.group
          ? {
              ...state.group,
              driver,
            }
          : undefined,
      }));
    },
  );

  onGroup(SocketEvents.ROUTE_UPDATED, ({ route }: { route: Route | null }) => {
    useGroupStore.getState().setGroupRoute(route);
  });

  onGroup(SocketEvents.MEMBER_UPDATED, ({ user }: { user: MemberUpdate }) => {
    updateGroupMember(user);
    // This user's own profile or crown, changed in another tab. Only those:
    // the page keeps its own position.
    const profile = Object.fromEntries(
      Object.entries(user).filter(([key]) => ownFields.includes(key)),
    );
    useUserStore.setState((state) =>
      state.user?.id === user.id && Object.keys(profile).length
        ? { user: { ...state.user, ...profile } }
        : state,
    );
  });

  // The user signed out on another device, and the server forgot their
  // position. A page that still shares it sends it again; the next move
  // retries a failure.
  socket.on(SocketEvents.RESEND_LOCATION, () => {
    const { user } = useUserStore.getState();
    if (!user?.location || user.demoExpiresAt) return;
    if (!useGroupStore.getState().group) return;
    userApi.updateLocation(user.location).catch(() => {});
  });

  socket.on(
    SocketEvents.DRIVER_HEADING_UPDATED,
    ({ userId, heading }: { userId: string; heading: number }) => {
      updateDriverHeading(userId, heading);
    },
  );

  onGroup(SocketEvents.TRIP_STARTED, ({ trip }: { trip: ActiveTrip }) => {
    setActiveTrip(trip);
    if (!drives(trip)) toast("The trip has started");
  });

  // Stops checked off, or the route changed
  onGroup(SocketEvents.TRIP_UPDATED, ({ trip }: { trip: ActiveTrip }) =>
    updateActiveTrip(trip),
  );

  onGroup(
    SocketEvents.TRIP_CANCELLED,
    ({ tripId, message }: { tripId: string; message: string }) => {
      if (!droveTrip(tripId)) toast(message);
      endActiveTrip(tripId);
    },
  );

  // Participants, including riders who have left the group since the trip
  // started, get a link to the trip; the rest of the group a plain notice
  onGroup(
    SocketEvents.TRIP_FINISHED,
    ({
      tripId,
      message,
      onTrip,
    }: {
      tripId: string;
      message: string;
      onTrip: boolean;
    }) => {
      if (!droveTrip(tripId)) {
        if (onTrip) tripToast(message, tripId);
        else toast(message);
      }
      endActiveTrip(tripId);
      tripFinished(tripId);
    },
  );

  // The driver hears when a rider marks a share paid, the rider when the
  // driver confirms it
  socket.on(SocketEvents.SHARE_UPDATED, (update: ShareUpdate) => {
    applyShare(update.tripId, update.share);
    const notice = shareNotice(update, useUserStore.getState().user?.id);
    if (notice) tripToast(notice, update.tripId);
  });
};
