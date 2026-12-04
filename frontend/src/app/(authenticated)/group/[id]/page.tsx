"use client";
import dynamic from "next/dynamic";
import { useGroupStore } from "@/stores/GroupStore";
import { LogOut } from "lucide-react";
import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useUserStore } from "@/stores/UserStore";
import PassengerControls from "./Controls/PassengerControls";
import DriverControls from "./Controls/DriverControls";
import { useLeaveGroup } from "@/components/LeaveGroupDialog";

// mapbox-gl is large and needs the browser, so it loads with this page only
const Map = dynamic(() => import("@/components/Map"), { ssr: false });

export default function GroupPage() {
  const user = useUserStore((s) => s.user);
  const { group, loadingGroup } = useGroupStore();
  const { leave, dialog, busy } = useLeaveGroup();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const isDriver = group?.driver?.id === user?.id;

  useEffect(() => {
    if (loadingGroup) return;
    // Replaced, so Back does not return to a group the user is not in
    if (!group) router.replace("/home");
    // A user is in one group at a time, so any other id in the URL is stale
    else if (group.id !== id) router.replace(`/group/${group.id}`);
  }, [group, loadingGroup, router, id]);

  if (loadingGroup) {
    return <LoadingSpinner text="Loading group information..." />;
  }

  if (!loadingGroup && !group) {
    return null;
  }

  return (
    <>
      {/* Fills what the header leaves of the screen. Takes focus when the
          button that had it goes away (see focusMain). */}
      <main
        tabIndex={-1}
        className="relative w-full flex-1 min-h-0 p-0 outline-none"
      >
        <h1 className="sr-only">Your group</h1>
        {/* Control Panel */}
        {isDriver ? <DriverControls /> : <PassengerControls />}

        {/* An exit icon, labelled where there is room, as an X would read
            as closing the map */}
        <div className="absolute right-4 top-4 z-20 md:right-6 md:top-6">
          <button
            aria-label="Leave group"
            title="Leave group"
            className="flex items-center gap-2 p-2 md:px-4 bg-surface rounded-full shadow-md font-body font-semibold text-gray-700 hover:bg-gray-100 transition disabled:opacity-60 disabled:cursor-not-allowed"
            onClick={leave}
            disabled={busy}
            aria-busy={busy}
          >
            <LogOut aria-hidden className="w-6 h-6 md:w-5 md:h-5" />
            <span className="max-md:hidden">Leave</span>
          </button>
        </div>
        {dialog}
        {/* Map */}
        <Map fitGroupRoute />
      </main>
    </>
  );
}
