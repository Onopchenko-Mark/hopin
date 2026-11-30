"use client";
import { useState } from "react";
import Button from "@/components/buttons/Button";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { User } from "@/types/user";

// Returns what a leave button calls and the dialog to render next to it. An
// owner leaving other members behind is asked whether to hand the group over
// or delete it; everybody else leaves at once.
export const useLeaveGroup = () => {
  const [open, setOpen] = useState(false);
  const group = useGroupStore((s) => s.group);
  const leaveGroup = useGroupStore((s) => s.leaveGroup);
  const userId = useUserStore((s) => s.user?.id);

  const others = group?.members.filter((m) => m.id !== userId) ?? [];
  const mustChoose = group?.owner?.id === userId && others.length > 0;

  const leave = () => (mustChoose ? setOpen(true) : leaveGroup());
  const dialog =
    open && mustChoose ? (
      <LeaveGroupDialog members={others} onClose={() => setOpen(false)} />
    ) : null;
  return { leave, dialog };
};

// members arrive longest-standing first, so the first is preselected
const LeaveGroupDialog = ({
  members,
  onClose,
}: {
  members: User[];
  onClose: () => void;
}) => {
  const leaveGroup = useGroupStore((s) => s.leaveGroup);
  const [action, setAction] = useState<"transfer" | "delete">("transfer");
  const [picked, setNewOwnerId] = useState(members[0].id);
  // Falls back to the first member if the picked one leaves meanwhile
  const newOwnerId = members.some((m) => m.id === picked)
    ? picked
    : members[0].id;
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    await leaveGroup(action === "delete" ? { action } : { action, newOwnerId });
    setBusy(false);
    onClose();
  };

  return (
    <div className="fixed z-50 inset-0 flex items-center justify-center bg-gray-800/10 backdrop-blur-sm px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-group-title"
        className="bg-white p-6 rounded-lg shadow-lg flex flex-col gap-4 w-full max-w-sm"
      >
        <h6 id="leave-group-title">Leave group</h6>
        <p className="text-sm text-gray-600">
          You own this group. Choose what happens to it when you leave.
        </p>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="leave-action"
            checked={action === "transfer"}
            onChange={() => setAction("transfer")}
          />
          Make another member the owner
        </label>
        <select
          aria-label="New owner"
          className="border border-gray-300 rounded-md p-2 ml-6 disabled:opacity-50"
          value={newOwnerId}
          disabled={action !== "transfer"}
          onChange={(e) => setNewOwnerId(e.target.value)}
        >
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="leave-action"
            checked={action === "delete"}
            onChange={() => setAction("delete")}
          />
          Delete the group for everyone
        </label>
        <div className="flex justify-end gap-4">
          <Button text="Cancel" variant="outline" onClick={onClose} />
          <Button
            text={action === "delete" ? "Delete group" : "Leave"}
            onClick={confirm}
            disabled={busy}
          />
        </div>
      </div>
    </div>
  );
};
