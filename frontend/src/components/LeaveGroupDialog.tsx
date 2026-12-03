"use client";
import { useState } from "react";
import { flushSync } from "react-dom";
import Button from "@/components/buttons/Button";
import Dialog, { focusMain } from "@/components/Dialog";
import { confirmTripCancel, useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { User } from "@/types/user";

// Returns what a leave button calls and the dialog to render next to it. An
// owner leaving other members behind is asked whether to hand the group over
// or delete it; everybody else leaves at once. busy is true while a leave
// or driver change is in flight.
export const useLeaveGroup = () => {
  const [open, setOpen] = useState(false);
  const group = useGroupStore((s) => s.group);
  const leaveGroup = useGroupStore((s) => s.leaveGroup);
  const busy = useGroupStore((s) => s.pendingAction !== null);
  const userId = useUserStore((s) => s.user?.id);

  const others = group?.members.filter((m) => m.id !== userId) ?? [];
  const mustChoose = group?.owner?.id === userId && others.length > 0;
  // Everyone else left while the dialog was open: drop the pending leave so
  // a later joiner does not open it again
  if (open && !mustChoose) setOpen(false);

  const leave = async (e: React.MouseEvent<HTMLElement>) => {
    const button = e.currentTarget;
    if (useGroupStore.getState().pendingAction) return;
    if (
      group?.driver?.id === userId &&
      !(await confirmTripCancel({
        title: "Leave the group?",
        confirmText: "Leave",
        cancelText: "Stay",
      }))
    ) {
      return;
    }
    // Members may have come or gone while the question was open
    const now = useGroupStore.getState().group;
    if (now?.owner?.id === userId && now?.members.some((m) => m.id !== userId))
      setOpen(true);
    // The focused leave button goes away with the group. When leaving fails
    // it stays, but being disabled meanwhile may have cost it the focus.
    else if (await leaveGroup()) focusMain();
    else if (document.activeElement === document.body) button.focus();
  };
  const dialog =
    open && mustChoose ? (
      <LeaveGroupDialog members={others} onClose={() => setOpen(false)} />
    ) : null;
  return { leave, dialog, busy };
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
  const hasTrip = useGroupStore((s) => !!s.group?.activeTrip);
  const [action, setAction] = useState<"transfer" | "delete">("transfer");
  const [picked, setNewOwnerId] = useState(members[0].id);
  // Falls back to the first member if the picked one leaves meanwhile
  const newOwnerId = members.some((m) => m.id === picked)
    ? picked
    : members[0].id;
  const [busy, setBusy] = useState(false);

  // Stays open with the choice made when leaving fails, and the button gets
  // back the focus that being disabled meanwhile may have cost it
  const confirm = async (e: React.MouseEvent<HTMLElement>) => {
    const button = e.currentTarget;
    setBusy(true);
    const left = await leaveGroup(
      action === "delete" ? { action } : { action, newOwnerId },
    );
    if (left) return onClose();
    flushSync(() => setBusy(false));
    if (document.activeElement === document.body) button.focus();
  };

  return (
    <Dialog
      labelledBy="leave-group-title"
      onClose={onClose}
      className="w-[calc(100%-2rem)] max-w-sm"
    >
      <div className="flex flex-col gap-4">
        <h2
          id="leave-group-title"
          className="text-2xl font-normal leading-(--text-2xl--line-height) tracking-tight"
        >
          Leave group
        </h2>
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
        {action === "delete" && hasTrip && (
          <p role="alert" className="text-sm text-red-700">
            This also cancels the trip in progress. Nothing will be recorded,
            and nobody owes anything for it.
          </p>
        )}
        <div className="flex justify-end gap-4">
          <Button text="Cancel" variant="outline" onClick={onClose} />
          <Button
            text={action === "delete" ? "Delete group" : "Leave"}
            onClick={confirm}
            disabled={busy}
          />
        </div>
      </div>
    </Dialog>
  );
};
