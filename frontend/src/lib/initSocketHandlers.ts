import { Socket } from "socket.io-client";
import {
  useGroupStore,
  updateGroupMember,
  removeGroupMember,
  addGroupMember,
  updateDriverHeading,
  resyncGroup,
  setGroupOwner,
} from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import toast from "react-hot-toast";
import { User } from "@/types/user";
import { SocketEvents } from "@/lib/socketEvents";

export const initSocketHandlers = (socket: Socket) => {
  // The server puts the socket in its group room. Events sent while it was
  // disconnected are lost, so re-read the group on every (re)connect.
  socket.on("connect", () => {
    console.log("WebSocket connected:", socket.id);
    resyncGroup();
  });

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
};
