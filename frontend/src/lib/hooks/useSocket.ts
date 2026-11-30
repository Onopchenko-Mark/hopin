"use client";
import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useUserStore } from "@/stores/UserStore";
import { useSocketStore } from "@/stores/SocketStore";

// Keeps one socket open while a user is signed in, and opens a new one when
// the session's token changes
const useSocket = () => {
  const { data: session } = useSession();
  const token = session?.accessToken;
  const userId = useUserStore((s) => s.user?.id);
  const connectSocket = useSocketStore((s) => s.connectSocket);
  const disconnectSocket = useSocketStore((s) => s.disconnectSocket);

  useEffect(() => {
    if (!token || !userId) return;
    connectSocket();
    return disconnectSocket;
  }, [token, userId, connectSocket, disconnectSocket]);
};

export default useSocket;
