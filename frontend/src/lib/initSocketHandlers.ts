import { Socket } from "socket.io-client";
import {
  useGroupStore,
  updateGroupMember,
  removeGroupMember,
  addGroupMember,
  updateDriverHeading,
  resyncGroup,
} from "@/stores/GroupStore";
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
      removeGroupMember(userId);
      toast(`${username} left the group.`);
    },
  );

  socket.on(SocketEvents.GROUP_DELETED, () => {
    useGroupStore.getState().setGroup(undefined);
    toast("Group has been deleted");
    window.location.href = "/home";
  });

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

  socket.on(SocketEvents.DRIVER_HEADING_UPDATED, ({ heading }) => {
    updateDriverHeading(heading);
  });
};
