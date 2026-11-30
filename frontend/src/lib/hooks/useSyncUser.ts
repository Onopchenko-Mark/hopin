"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import { useUserStore } from "@/stores/UserStore";
import useLocation from "./useLocation";
import { getUserGroup } from "@/stores/GroupStore";
import { setCachedSession } from "@/lib/apis/api";
import { ApiError } from "@/utils/apiUtils";

export const useSyncUser = () => {
  const { data: session, status } = useSession();
  const token = session?.accessToken;
  const userId = useUserStore((s) => s.user?.id);
  const setLoading = useUserStore((s) => s.setLoading);
  const refreshUser = useUserStore((s) => s.refreshUser);
  const updateLocation = useUserStore((s) => s.updateLocation);
  const location = useLocation();
  // Set once the server refuses positions for lack of a subscription
  const locationRefused = useRef(false);

  useEffect(() => {
    if (status !== "loading") setCachedSession(session);
  }, [session, status]);

  // Fetch group data if user is authenticated
  useEffect(() => {
    if (userId) getUserGroup();
  }, [userId]);

  // Reload the user when the token changes. NextAuth hands out a new session
  // object on every tab focus, so depending on it would reload the page.
  useEffect(() => {
    if (status === "loading") return; // Wait for session to load
    if (status === "unauthenticated") {
      setLoading(false);
      return;
    }
    refreshUser();
  }, [token, status, setLoading, refreshUser]);

  // Synchronize user location with the server
  useEffect(() => {
    if (!userId || !location || locationRefused.current) return;

    updateLocation(location).catch((error) => {
      // 402: retrying every move would only fail again. 401: signing out.
      if (error instanceof ApiError && error.status === 402) {
        locationRefused.current = true;
      } else if (!(error instanceof ApiError && error.status === 401)) {
        // One toast at a time however often this fails
        toast.error("Failed to update your location.", { id: "location-sync" });
      }
    });
  }, [userId, location, updateLocation]);
};
