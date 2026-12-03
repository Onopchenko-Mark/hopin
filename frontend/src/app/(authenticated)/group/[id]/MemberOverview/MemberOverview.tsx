"use client";
import { useGroupStore } from "@/stores/GroupStore";
import DriverSection from "./DriverSection";
import PassengerSection from "./PassengerSection";
import GroupCode from "@/components/GroupCode";

type MemberOverviewProps = {
  showHeader?: boolean;
};

const MemberOverview = ({ showHeader = true }: MemberOverviewProps) => {
  const group = useGroupStore((s) => s.group);

  if (!group) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-gray-500">Loading group information...</div>
      </div>
    );
  }

  const { id, driver, members } = group;

  const filteredMembers = members.filter((member) => {
    return member.id !== driver?.id;
  });

  // A card of its own for riders; inside the driver's card it is a tab
  return (
    <div
      className={
        showHeader
          ? "min-h-0 w-full flex flex-col bg-surface md:rounded-xl md:shadow-md"
          : "min-h-0 w-full flex flex-col"
      }
    >
      {showHeader && (
        <h2 className="shrink-0 px-4 pt-4 pb-1 font-heading text-lg font-semibold tracking-tight text-gray-900">
          Members ({members.length})
        </h2>
      )}

      <div className="min-h-0 w-full flex flex-col gap-3 p-3 items-center overflow-y-auto max-md:scrollbar-hidden">
        <DriverSection driver={driver} />
        <PassengerSection members={filteredMembers} />
      </div>

      {/* The code others join with */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-2 border-t border-gray-200">
        <span className="font-body text-sm text-gray-600">
          Invite with this code
        </span>
        <GroupCode code={id} />
      </div>
    </div>
  );
};

export default MemberOverview;
