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

interface UserState {
  user: User | null;
  loadingUser: boolean;
  setUser: (user: User | null) => void;
  setLoading: (loading: boolean) => void;
  refreshUser: () => Promise<void>;
  updateProfile: (formData: FormData) => Promise<User>;
  updateLocation: (location: Coordinates, share: boolean) => Promise<void>;
  signOut: (callbackUrl?: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
}

// The server keeps no position outside a group, so a user it sends keeps the
// page's own, which updateLocation keeps current
const withOwnLocation = (fresh: User): User => ({
  ...fresh,
  location: useUserStore.getState().user?.location ?? fresh.location,
});

export const useUserStore = create<UserState>((set, get) => ({
  user: null,
  loadingUser: true,
  setUser: (user) => set({ user: user && withOwnLocation(user) }),
  setLoading: (loading) => set({ loadingUser: loading }),

  // The blocking loader only shows until the first load; later refreshes
  // keep the page mounted
  refreshUser: async () => {
    if (!get().user) set({ loadingUser: true });
    try {
      const user = withOwnLocation(await authApi.getCurrentUser());
      set({ user, loadingUser: false });
    } catch (error: unknown) {
      // The API client is already signing out an ended session (401)
      if (error instanceof ApiError && error.status === 401) return;
      console.error("Failed to refresh user data:", error);
      toast.error("Failed to refresh user data. Please try again.");

      set({ user: null, loadingUser: false });
      await nextAuthSignOut({ callbackUrl: "/" });
    }
  },

  updateProfile: async (userData) => {
    try {
      const updatedUser = withOwnLocation(
        await userApi.updateProfile(userData),
      );
      set({ user: updatedUser });
      toast.success("Profile updated successfully!");
      return updatedUser;
    } catch (error: unknown) {
      console.error("Failed to update profile:", error);
      toast.error("Failed to update profile. Please try again.");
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
  // session and start a second sign-out to "/?expired=1". The backend also
  // forgets the last position (and deletes a demo); a failed request does not
  // stop the sign-out.
  signOut: async (callbackUrl = "/") => {
    forgetStoredLocation();
    useSocketStore.getState().disconnectSocket();
    try {
      await authApi.signOut();
    } catch (error) {
      console.error("Backend sign out failed:", error);
    } finally {
      await nextAuthSignOut({ callbackUrl });
    }
  },

  // Deleting the account revokes its tokens, so only the NextAuth session is
  // left to end. The socket is closed first, as for signOut.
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
    await nextAuthSignOut({ callbackUrl: "/" });
  },
}));
