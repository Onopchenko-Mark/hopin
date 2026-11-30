"use client";
import Link from "next/link";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import DriverSection from "./DriverSection";
import PassengerSection from "./PassengerSection";

type MemberOverviewProps = {
  showHeader?: boolean;
};

const MemberOverview = ({ showHeader = true }: MemberOverviewProps) => {
  const group = useGroupStore((s) => s.group);
  const userId = useUserStore((s) => s.user?.id);

  if (!group) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-gray-500">Loading group information...</div>
      </div>
    );
  }

  const { id, driver, members, owner, capacity, canUpgrade } = group;
  // Nobody else can join until the owner subscribes
  const showUpgrade =
    canUpgrade && owner?.id === userId && members.length >= capacity;

  const filteredMembers = members.filter((member) => {
    return member.id !== driver?.id;
  });

  return (
    <div className="h-full w-full flex flex-col rounded-lg overflow-clip bg-white shadow-sm">
      {/* Header */}
      {showHeader && (
        <div className="content-center bg-orange-600 px-4 py-2">
          <div className="text-lg font-semibold text-center text-white">
            Participants ({members.length})
          </div>
        </div>
      )}

      {/* Body */}
      <div className="h-full w-full flex flex-col gap-4 p-4 items-center overflow-y-scroll scrollbar-hidden">
        {/* Driver Section */}
        <DriverSection driver={driver} />
        {/* Ready Users List */}
        <PassengerSection members={filteredMembers} />
      </div>

      {showUpgrade && (
        <Link
          href="/account/subscribe"
          className="w-full px-4 py-3 bg-orange-50 text-center text-sm text-orange-900 hover:bg-orange-100"
        >
          Your group is full: free groups hold {capacity} members.{" "}
          <span className="font-semibold underline">
            Upgrade to allow more members
          </span>
        </Link>
      )}

      {/* Footer (Room Code) */}
      <div className="w-full flex flex-col items-center p-4 bg-orange-600">
        {/* The h5 size at the h2 level, below the page's h1 */}
        <h2 className="text-3xl tracking-tight font-semibold text-white">
          {id}
        </h2>
        <div className="label text-white text-center">
          Share this code with your group!
        </div>
      </div>
    </div>
  );
};

export default MemberOverview;
