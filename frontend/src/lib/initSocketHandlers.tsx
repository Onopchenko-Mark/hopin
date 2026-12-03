import { Socket } from "socket.io-client";
import {
  useGroupStore,
  updateGroupMember,
  removeGroupMember,
  addGroupMember,
  updateDriverHeading,
  resyncGroup,
  setGroupOwner,
  setActiveTrip,
  updateActiveTrip,
  endActiveTrip,
  lastEndingTrip,
} from "@/stores/GroupStore";
import { applyShare, tripFinished } from "@/stores/TripStore";
import { ActiveTrip, ShareUpdate } from "@/types/trip";
import { shareNotice } from "@/lib/shares";
import { openAccount } from "@/lib/accountModal";
import { useUserStore } from "@/stores/UserStore";
import { userApi } from "@/lib/apis/userAPI";
import toast from "react-hot-toast";
import { User } from "@/types/user";
import { SocketEvents } from "@/lib/socketEvents";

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

export const initSocketHandlers = (socket: Socket) => {
  // The server puts the socket in its group room. Events sent while it was
  // disconnected are lost, so re-read the group on every (re)connect.
  socket.on("connect", resyncGroup);

  socket.on(SocketEvents.NEW_MEMBER, ({ user }: { user: User }) => {
    addGroupMember(user);
    toast(`${user.name} joined the group`);
  });

  socket.on(
    SocketEvents.MEMBER_LEFT,
    ({ userId, username }: { userId: string; username: string }) => {
      // This user left from another tab; the group page then goes home
      if (userId === useUserStore.getState().user?.id) {
        useGroupStore.getState().setGroup(undefined);
        return;
      }
      removeGroupMember(userId);
      toast(`${username} left the group.`);
    },
  );

  socket.on(SocketEvents.GROUP_DELETED, ({ userId }: { userId?: string }) => {
    if (!useGroupStore.getState().group) return;
    useGroupStore.getState().setGroup(undefined);
    // Not to the user whose leaving deleted it, in any of their tabs
    if (userId && userId === useUserStore.getState().user?.id) return;
    toast("Group has been deleted");
  });

  socket.on(SocketEvents.OWNER_CHANGED, ({ owner }: { owner: User }) =>
    setGroupOwner(owner),
  );

  socket.on(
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

  socket.on(SocketEvents.ROUTE_UPDATED, ({ route }) => {
    useGroupStore.getState().setGroupRoute(route);
  });

  socket.on(SocketEvents.MEMBER_UPDATED, ({ user }) => {
    updateGroupMember(user);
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

  socket.on(SocketEvents.TRIP_STARTED, ({ trip }: { trip: ActiveTrip }) => {
    setActiveTrip(trip);
    if (!drives(trip)) toast("The trip has started");
  });

  // Stops checked off, or the route changed
  socket.on(SocketEvents.TRIP_UPDATED, ({ trip }: { trip: ActiveTrip }) =>
    updateActiveTrip(trip),
  );

  socket.on(
    SocketEvents.TRIP_CANCELLED,
    ({ tripId, message }: { tripId: string; message: string }) => {
      if (!droveTrip(tripId)) toast(message);
      endActiveTrip(tripId);
    },
  );

  // Also reaches riders who have left the group since the trip started
  socket.on(
    SocketEvents.TRIP_FINISHED,
    ({ tripId, message }: { tripId: string; message: string }) => {
      if (!droveTrip(tripId)) tripToast(message, tripId);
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
