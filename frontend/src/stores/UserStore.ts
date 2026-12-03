import { create } from "zustand";
import { User } from "@/types/user";
import { Coordinates } from "@/types/location";
import toast from "react-hot-toast";
import { userApi } from "@/lib/apis/userAPI";
import { authApi } from "@/lib/apis/authAPI";
import { useSocketStore } from "@/stores/SocketStore";
import { signOut as nextAuthSignOut } from "next-auth/react";
import { ApiError } from "@/utils/apiUtils";
import { forgetStoredLocation } from "@/lib/hooks/useLocation";
import { claimSignOut, releaseSignOut } from "@/lib/apis/api";

interface UserState {
  user: User | null;
  loadingUser: boolean;
  // The first load failed for a reason that says nothing about the session
  userLoadFailed: boolean;
  signingOut: boolean;
  setUser: (user: User | null) => void;
  setLoading: (loading: boolean) => void;
  refreshUser: () => Promise<void>;
  updateProfile: (formData: FormData) => Promise<User>;
  updateLocation: (location: Coordinates, share: boolean) => Promise<void>;
  signOut: (callbackUrl?: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
}

// No answer, a rate limit or a server error says nothing about the session
const isTransient = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === undefined || error.status === 429 || error.status >= 500);

// The server keeps no position outside a group, so a user it sends keeps the
// page's own, which updateLocation keeps current. The server's may be another
// device's, which this page must never send as its own.
const withOwnLocation = (fresh: User): User => ({
  ...fresh,
  location: useUserStore.getState().user?.location ?? null,
});

export const useUserStore = create<UserState>((set, get) => ({
  user: null,
  loadingUser: true,
  userLoadFailed: false,
  signingOut: false,
  setUser: (user) => set({ user: user && withOwnLocation(user) }),
  setLoading: (loading) => set({ loadingUser: loading }),

  // The blocking loader only shows until the first load; later refreshes
  // keep the page mounted. An outage keeps the session: the page offers a
  // retry until a user is loaded.
  refreshUser: async () => {
    set({ userLoadFailed: false, ...(!get().user && { loadingUser: true }) });
    try {
      const user = withOwnLocation(await authApi.getCurrentUser());
      set({ user, loadingUser: false });
    } catch (error: unknown) {
      // The API client is already signing out an ended session (401)
      if (error instanceof ApiError && error.status === 401) return;
      console.error("Failed to refresh user data:", error);
      if (isTransient(error)) {
        toast.error("Could not reach the server. Please try again.", {
          id: "refresh-user",
        });
        set({ loadingUser: false, userLoadFailed: !get().user });
        return;
      }
      // The account is gone: sign out properly, so the backend hears of it
      toast.error("Failed to refresh user data. Please try again.", {
        id: "refresh-user",
      });
      await get().signOut("/");
    }
  },

  updateProfile: async (userData) => {
    try {
      const updatedUser = withOwnLocation(
        await userApi.updateProfile(userData),
      );
      set({ user: updatedUser });
      return updatedUser;
    } catch (error: unknown) {
      console.error("Failed to update profile:", error);
      // The server says why, such as a file that is too large
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Failed to update profile. Please try again.",
      );
      throw error;
    }
  },

  // The page's own copy is always current; the server gets the position only
  // when it is shared. Throws on failure; useSyncUser decides what the user
  // sees.
  updateLocation: async (location, share) => {
    const currentUser = get().user;
    if (currentUser) set({ user: { ...currentUser, location } });
    if (share) await userApi.updateLocation(location);
  },

  // The user is not cleared here: the page reload that ends the sign-out
  // resets the store, and clearing it first flashes the signed-out screen
  // with a "You must be logged in" error. The socket is closed first: the
  // server closing it for this sign-out would otherwise look like an ended
  // session and start a second sign-out to the expired page. The backend also
  // forgets the last position (and deletes a demo); a failed request does not
  // stop the sign-out. A call while a sign-out runs does nothing: it would
  // send the revoked token, and that 401 would race this redirect.
  signOut: async (callbackUrl = "/") => {
    if (!claimSignOut()) return;
    set({ signingOut: true });
    forgetStoredLocation();
    useSocketStore.getState().disconnectSocket();
    try {
      await authApi.signOut();
    } catch (error) {
      console.error("Backend sign out failed:", error);
    }
    try {
      await nextAuthSignOut({ callbackUrl });
    } catch (error) {
      // Nothing navigated, so the user can try again
      releaseSignOut();
      set({ signingOut: false });
      throw error;
    }
  },

  // Deleting the account revokes its tokens, so only the NextAuth session is
  // left to end, and this sign-out owns the redirect: a request that 401s
  // now must not send the user to "/?expired=1". The socket is closed first,
  // as for signOut.
  deleteAccount: async () => {
    useSocketStore.getState().disconnectSocket();
    try {
      await userApi.deleteUser();
    } catch (error: unknown) {
      useSocketStore.getState().connectSocket();
      console.error("Error deleting account:", error);
      toast.error("Failed to delete account. Please try again.");
      throw error;
    }
    toast.success("Account deleted successfully");
    if (claimSignOut()) await nextAuthSignOut({ callbackUrl: "/" });
  },
}));
