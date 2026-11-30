import { create } from "zustand";
import { Socket, io } from "socket.io-client";
import { getSession } from "next-auth/react";
import { initSocketHandlers } from "@/lib/initSocketHandlers";
import { authApi } from "@/lib/apis/authAPI";

type SocketState = {
  socket: Socket | null;
  connectSocket: () => void;
  disconnectSocket: () => void;
};

const socketURI = process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8080";

export const useSocketStore = create<SocketState>((set, get) => ({
  socket: null,
  connectSocket: () => {
    get().socket?.disconnect();
    const socket = io(socketURI, {
      // Called on every (re)connect, so a reconnect sends the current token
      // rather than the one the socket was created with
      auth: (cb) => {
        getSession({ broadcast: false }).then(
          (session) => cb({ token: session?.accessToken }),
          () => cb({}),
        );
      },
      withCredentials: true,
      transports: ["websocket"],
      reconnectionDelay: 1000,
      autoConnect: false,
    });

    socket.on("disconnect", (reason) => {
      console.log("WebSocket disconnected:", reason);
      // The server closes the socket when its token ends: expired, or revoked
      // because the account was deleted on another device. If so, this
      // request's 401 signs the user out.
      if (reason === "io server disconnect") {
        authApi.getCurrentUser().catch(() => {});
      }
    });

    socket.on("connect_error", (err) => {
      console.error("WebSocket connection error:", err);
      // The server refused the handshake, and no retry follows. If that was
      // an expired token, this request's 401 signs the user out.
      if (!socket.active) authApi.getCurrentUser().catch(() => {});
    });

    // Register every handler before connecting so no early event is missed
    initSocketHandlers(socket);
    socket.connect();
    set({ socket });
  },
  disconnectSocket: () => {
    set((state) => {
      state.socket?.disconnect();
      return { socket: null };
    });
  },
}));
