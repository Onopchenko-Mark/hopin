"use client";

import Header from "@/components/Header";
import { useEffect } from "react";
import toast from "react-hot-toast";
import { useUserStore } from "@/stores/UserStore";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useSyncUser } from "@/lib/hooks/useSyncUser";
import useSocket from "@/lib/hooks/useSocket";
import DemoBanner from "@/components/DemoBanner";
import AccountModal from "@/components/account/AccountModal";
import ConfirmHost from "@/components/ConfirmHost";

const AuthLayout = ({ children }: { children: React.ReactNode }) => {
  const user = useUserStore((state) => state.user);
  const loading = useUserStore((state) => state.loadingUser);
  const loadFailed = useUserStore((state) => state.userLoadFailed);
  const refreshUser = useUserStore((state) => state.refreshUser);

  useSyncUser();
  useSocket();

  // Checks if the user is logged in (this layout wraps protected pages)
  useEffect(() => {
    if (!loading && !user && !loadFailed) {
      toast.error("You must be logged in to view this page.");
    }
  }, [loading, user, loadFailed]);

  if (loading) {
    return <LoadingSpinner text="Loading your data..." />;
  }
  // The server could not be reached; the session is still good
  if (!user && loadFailed) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4">
        We could not load your data.
        <button
          type="button"
          onClick={() => refreshUser()}
          className="rounded-sm bg-orange-600 p-2 font-semibold text-white hover:brightness-110"
        >
          Retry
        </button>
      </div>
    );
  }
  if (!user) {
    return (
      <div className="flex items-center justify-center h-screen">
        You must be logged in to view this page.
      </div>
    );
  }

  return (
    // Every page below the header fills what is left of the screen
    <div className="flex flex-col h-dvh">
      <DemoBanner />
      <Header />
      {children}
      <AccountModal />
      <ConfirmHost />
    </div>
  );
};

export default AuthLayout;
