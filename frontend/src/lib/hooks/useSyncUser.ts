"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import { useUserStore } from "@/stores/UserStore";
import useLocation, { LocationError } from "./useLocation";
import { getUserGroup, useGroupStore } from "@/stores/GroupStore";
import { reloadEndedSession, setCachedSession } from "@/lib/apis/api";
import { ApiError } from "@/utils/apiUtils";

export const useSyncUser = () => {
  const { data: session, status } = useSession();
  const token = session?.accessToken;
  const userId = useUserStore((s) => s.user?.id);
  const setLoading = useUserStore((s) => s.setLoading);
  const refreshUser = useUserStore((s) => s.refreshUser);
  const updateLocation = useUserStore((s) => s.updateLocation);
  // A demo visitor stays where the demo put them: the browser is never asked
  // for their position, and the page takes the group's copy of it
  const isDemo = useUserStore((s) => !!s.user?.demoExpiresAt);
  const { location: deviceLocation, error: locationError } = useLocation(
    !!userId && !isDemo,
  );
  const demoLocation = useGroupStore(
    (s) => s.group?.members.find((m) => m.id === userId)?.location,
  );
  const location = isDemo ? demoLocation : deviceLocation;
  const inGroup = useGroupStore((s) => !!s.group);

  useEffect(() => {
    if (status !== "loading") setCachedSession(session);
  }, [session, status]);

  // Fetch group data if user is authenticated
  useEffect(() => {
    if (userId) getUserGroup();
  }, [userId]);

  // Reload the user when the token changes. NextAuth hands out a new session
  // object on every tab focus, so depending on it would reload the page. A
  // session gone under a loaded user (signed out in another tab) leaves the
  // page; the user is read, not a dependency, so loading it adds no refresh.
  useEffect(() => {
    if (status === "loading") return; // Wait for session to load
    if (status === "unauthenticated") {
      if (useUserStore.getState().user) reloadEndedSession();
      else setLoading(false);
      return;
    }
    refreshUser();
  }, [token, status, setLoading, refreshUser]);

  // Only a group sees the user's position, so only then is its absence
  // worth saying, once until it is fixed
  useEffect(() => {
    if (inGroup && !isDemo && locationError) {
      toast.error(locationErrors[locationError], {
        id: "location-off",
        duration: 8000,
      });
    } else {
      toast.dismiss("location-off");
    }
  }, [locationError, inGroup, isDemo]);

  // Only a group sees the user's position, so the server gets it only while
  // they are in one, and again on joining one: leaving forgot it
  useEffect(() => {
    if (!userId || !location) return;

    updateLocation(location, inGroup && !isDemo).catch((error) => {
      // 401: signing out. 429: sent too often; the next move sends a fresh one
      if (!(
        error instanceof ApiError && [401, 429].includes(error.status ?? 0)
      )) {
        // One toast at a time however often this fails
        toast.error("Failed to update your location.", { id: "location-sync" });
      }
    });
  }, [userId, location, inGroup, isDemo, updateLocation]);
};

const locationErrors: Record<LocationError, string> = {
  denied:
    "Location is blocked, so your group can't see where you are. Allow location for this site in your browser settings, then reload the page.",
  unavailable:
    "Your location can't be found right now, so your group can't see where you are.",
  unsupported:
    "This browser can't share your location, so your group can't see where you are.",
};
