import { create } from "zustand";
import { Socket, io } from "socket.io-client";
import { getSession } from "next-auth/react";
import { initSocketHandlers } from "@/lib/initSocketHandlers";
import { authApi } from "@/lib/apis/authAPI";
import { endSession, getCachedSession } from "@/lib/apis/api";
import { SocketEvents } from "@/lib/socketEvents";
import { ApiError } from "@/utils/apiUtils";

type SocketState = {
  socket: Socket | null;
  connectSocket: () => void;
  disconnectSocket: () => void;
};

const socketURI = process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8080";

// A refused handshake is retried after these, doubling up to the cap
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempt = 0;
const resetRetry = () => {
  clearTimeout(retryTimer);
  retryAttempt = 0;
};

export const useSocketStore = create<SocketState>((set, get) => ({
  socket: null,
  connectSocket: () => {
    resetRetry();
    get().socket?.disconnect();
    const socket = io(socketURI, {
      // Called on every (re)connect, so a reconnect sends the current token
      // rather than the one the socket was created with
      auth: (cb) => {
        // A failed fetch resolves null; the page's session still holds
        getSession({ broadcast: false })
          .then((session) => session ?? getCachedSession())
          .then(
            (session) => cb({ token: session?.accessToken }),
            () => cb({}),
          );
      },
      withCredentials: true,
      transports: ["websocket"],
      reconnectionDelay: 1000,
      autoConnect: false,
    });

    // The user signed out in another tab: this one follows, without saying
    // the session expired
    let signedOut = false;
    socket.on(SocketEvents.SIGNED_OUT, () => {
      signedOut = true;
      endSession("/");
    });

    socket.on("disconnect", (reason) => {
      // The server closes the socket when its token ends: expired, or revoked
      // because the account was deleted on another device. If so, this
      // request's 401 signs the user out. A sign-out elsewhere arrives as
      // SIGNED_OUT first.
      if (reason === "io server disconnect" && !signedOut) {
        authApi.getCurrentUser().catch(() => {});
      }
    });

    // Retries a refused handshake, unless this socket was replaced or closed
    const current = () => get().socket === socket;
    const retry = () => {
      if (!current()) return;
      clearTimeout(retryTimer);
      const delay = Math.min(RETRY_BASE_MS * 2 ** retryAttempt++, RETRY_MAX_MS);
      retryTimer = setTimeout(() => {
        if (current() && !socket.connected) socket.connect();
      }, delay);
    };
    socket.on("connect", resetRetry);

    socket.on("connect_error", (err) => {
      console.error("WebSocket connection error:", err);
      // A transport error is retried by socket.io itself
      if (socket.active) return;
      // The server refused the handshake, which socket.io never retries. If
      // the token expired, this request's 401 signs the user out; anything
      // else (a server or session blip) may pass, so try again later.
      authApi.getCurrentUser().then(retry, (error) => {
        if (!(error instanceof ApiError && error.status === 401)) retry();
      });
    });

    // Register every handler before connecting so no early event is missed
    initSocketHandlers(socket);
    socket.connect();
    set({ socket });
  },
  disconnectSocket: () => {
    resetRetry();
    set((state) => {
      state.socket?.disconnect();
      return { socket: null };
    });
  },
}));
