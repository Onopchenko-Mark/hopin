"use client";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { confirmDialog } from "@/lib/confirm";
import DriverSection from "./DriverSection";
import PassengerSection from "./PassengerSection";
import GroupCode from "@/components/GroupCode";

type MemberOverviewProps = {
  showHeader?: boolean;
};

// The owner's button to replace the join code, with what that does
const NewCode = () => {
  const newJoinCode = useGroupStore((s) => s.newJoinCode);
  const [busy, setBusy] = useState(false);

  const replace = async () => {
    const ok = await confirmDialog({
      title: "Make a new code?",
      message:
        "The current code stops working at once. Everyone in the group stays and sees the new code.",
      confirmText: "New code",
      cancelText: "Keep this code",
    });
    if (!ok) return;
    setBusy(true);
    await newJoinCode();
    setBusy(false);
  };

  return (
    <div className="flex items-center justify-between gap-3">
      <span id="new-code-hint" className="label text-gray-500">
        A new code stops the old one from working.
      </span>
      <button
        type="button"
        aria-describedby="new-code-hint"
        className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-md text-sm font-medium text-orange-700 hover:bg-orange-100 disabled:opacity-60 disabled:cursor-not-allowed"
        disabled={busy}
        onClick={replace}
      >
        <RefreshCw aria-hidden className="w-4 h-4" />
        New code
      </button>
    </div>
  );
};

const MemberOverview = ({ showHeader = true }: MemberOverviewProps) => {
  const group = useGroupStore((s) => s.group);
  const me = useUserStore((s) => s.user?.id);

  if (!group) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-gray-500">Loading group information...</div>
      </div>
    );
  }

  const { joinCode, driver, members, owner } = group;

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
      <div className="shrink-0 flex flex-col px-4 py-2 border-t border-gray-200">
        <div className="flex items-center justify-between gap-3">
          <span className="font-body text-sm text-gray-600">
            Invite with this code
          </span>
          <GroupCode code={joinCode} />
        </div>
        {me && owner?.id === me && <NewCode />}
      </div>
    </div>
  );
};

export default MemberOverview;
