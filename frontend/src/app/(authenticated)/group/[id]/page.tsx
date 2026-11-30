"use client";
import Map from "@/components/Map";
import { useGroupStore } from "@/stores/GroupStore";
import { X } from "lucide-react";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useUserStore } from "@/stores/UserStore";
import PassengerControls from "./Controls/PassengerControls";
import DriverControls from "./Controls/DriverControls";
import Head from "next/head";
import Header from "@/components/Header";
import { useLeaveGroup } from "@/components/LeaveGroupDialog";

export default function GroupPage() {
  const user = useUserStore((s) => s.user);
  const { group, loadingGroup } = useGroupStore();
  const { leave, dialog } = useLeaveGroup();
  const router = useRouter();
  const isDriver = group?.driver?.id === user?.id;

  useEffect(() => {
    if (!group && !loadingGroup) {
      router.push("/home");
      return;
    }
  }, [group, loadingGroup, router]);

  if (loadingGroup) {
    return <LoadingSpinner text="Loading group information..." />;
  }

  if (!loadingGroup && !group) {
    return null;
  }

  return (
    <>
      <div className="relative w-full h-screen">
        {/* Control Panel */}
        {/* <MobileParticipants> */}
        {isDriver ? <DriverControls /> : <PassengerControls />}
        {/* </MobileParticipants> */}

        {/* Leave group button */}
        <div className="absolute right-8 top-8 z-20">
          <button
            aria-label="Leave group"
            className="h-fit aspect-square p-2 bg-white rounded-full shadow-md hover:bg-gray-100 transition"
            onClick={leave}
          >
            <X className="w-6 h-6 text-gray-600" />
          </button>
        </div>
        {dialog}
        {/* Map */}
        <Map />
      </div>
    </>
  );
}
