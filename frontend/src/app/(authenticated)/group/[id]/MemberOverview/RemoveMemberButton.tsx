"use client";
import { useState } from "react";
import { UserMinus } from "lucide-react";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { confirmDialog } from "@/lib/confirm";
import { refocusAfter } from "@/components/Dialog";
import { User } from "@/types/user";

// The owner's button to take another member out of the group. Nothing for
// anyone else.
const RemoveMemberButton = ({ member }: { member: User }) => {
  const me = useUserStore((s) => s.user?.id);
  const ownerId = useGroupStore((s) => s.group?.owner?.id);
  const removeMember = useGroupStore((s) => s.removeMember);
  const [busy, setBusy] = useState(false);
  if (!me || ownerId !== me || member.id === me) return null;

  const name = member.name || "this member";
  const remove = async (button: HTMLElement) => {
    const { group } = useGroupStore.getState();
    const endsTrip = !!group?.activeTrip && group.driver?.id === member.id;
    const ok = await confirmDialog({
      title: `Remove ${name}?`,
      message:
        `${name} leaves the group at once and stops seeing where everyone is. ` +
        (endsTrip ? "This cancels the trip in progress. " : "") +
        "They can join again with the code until you make a new one.",
      confirmText: "Remove",
      cancelText: "Keep",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    await refocusAfter(button, () => removeMember(member.id));
    setBusy(false);
  };

  return (
    <button
      type="button"
      aria-label={`Remove ${name} from the group`}
      title="Remove from the group"
      className="p-2 rounded-md text-gray-600 hover:bg-gray-100 hover:text-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
      disabled={busy}
      onClick={(e) => remove(e.currentTarget)}
    >
      <UserMinus aria-hidden className="w-4 h-4" />
    </button>
  );
};

export default RemoveMemberButton;
