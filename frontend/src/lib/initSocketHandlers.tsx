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
  endActiveTrip,
} from "@/stores/GroupStore";
import { applyShare, tripFinished } from "@/stores/TripStore";
import { ActiveTrip, ShareUpdate } from "@/types/trip";
import { shareNotice } from "@/lib/shares";
import Link from "next/link";
import { useUserStore } from "@/stores/UserStore";
import toast from "react-hot-toast";
import { User } from "@/types/user";
import { SocketEvents } from "@/lib/socketEvents";

// The driver starts and ends the trip themselves and needs no notice of it.
// An ending trip is still the group's until its event arrives: the driver's
// own finish and cancel leave it to the event too, so this holds whichever of
// the response and the event comes first.
const drives = (trip?: ActiveTrip | null) =>
  trip?.participants.some(
    (p) => p.isDriver && p.userId === useUserStore.getState().user?.id,
  );
const droveTrip = (tripId: string) => {
  const trip = useGroupStore.getState().group?.activeTrip;
  return trip?.id === tripId && drives(trip);
};

// A notice that links to the trip, shown wherever the user is in the app
const tripToast = (message: string, tripId: string) =>
  toast(
    <span>
      {message}{" "}
      <Link
        href={`/account/trips/${tripId}`}
        className="font-semibold text-orange-700 underline"
      >
        View trip
      </Link>
    </span>,
    { duration: 10_000 },
  );

export const initSocketHandlers = (socket: Socket) => {
  // The server puts the socket in its group room. Events sent while it was
  // disconnected are lost, so re-read the group on every (re)connect.
  socket.on("connect", resyncGroup);

  socket.on(SocketEvents.NEW_MEMBER, ({ user }: { user: User }) => {
    addGroupMember(user);
    toast.success(`${user.name} joined the group!`);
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

  socket.on(SocketEvents.GROUP_DELETED, () => {
    if (!useGroupStore.getState().group) return;
    useGroupStore.getState().setGroup(undefined);
    toast("Group has been deleted");
  });

  socket.on(
    SocketEvents.OWNER_CHANGED,
    ({ owner, message }: { owner: User; message: string }) => {
      setGroupOwner(owner);
      toast(message);
    },
  );

  socket.on(
    SocketEvents.DRIVER_CHANGED,
    ({ driver, message }: { driver: User; message: string }) => {
      useGroupStore.setState((state) => ({
        group: state.group
          ? {
              ...state.group,
              driver,
            }
          : undefined,
      }));
      toast(message);
    },
  );

  socket.on(SocketEvents.ROUTE_UPDATED, ({ route }) => {
    useGroupStore.getState().setGroupRoute(route);
    toast("Route has been updated");
  });

  socket.on(SocketEvents.MEMBER_UPDATED, ({ user }) => {
    updateGroupMember(user);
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
