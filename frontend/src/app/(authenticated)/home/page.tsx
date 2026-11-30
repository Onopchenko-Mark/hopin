"use client";
import dynamic from "next/dynamic";
import Button from "@/components/buttons/Button";
import Input from "@/components/inputs/Input";
import { useGroupStore } from "@/stores/GroupStore";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLeaveGroup } from "@/components/LeaveGroupDialog";
import Dialog from "@/components/Dialog";

// mapbox-gl is large and needs the browser, so it loads with this page only
const Map = dynamic(() => import("@/components/Map"), { ssr: false });

export default function HomePage() {
  const { group, createGroup } = useGroupStore();
  const router = useRouter();
  const [showJoinModal, setShowJoinModal] = useState(false);

  const handleCreateGroup = async () => {
    const id = await createGroup();
    if (id) router.push(`/group/${id}`);
  };

  return (
    <>
      <div className="fixed inset-0">
        <div className="relative h-screen w-full">
          <Map />
        </div>
      </div>
      {group ? (
        <GroupInfoPopup groupId={group.id} />
      ) : (
        <div className="flex gap-8 items-center bg-white p-10 rounded-lg shadow-lg z-10 mb-4">
          <Button text="Create Group" onClick={handleCreateGroup} />
          <div className="text-lg">OR</div>

          <Button
            text="Join Group"
            variant="outline"
            onClick={() => setShowJoinModal((prev) => !prev)}
          />
          {showJoinModal && (
            <JoinGroupModal onClose={() => setShowJoinModal(false)} />
          )}
        </div>
      )}
    </>
  );
}

const GroupInfoPopup = ({ groupId }: { groupId: string }) => {
  const router = useRouter();
  const { leave, dialog } = useLeaveGroup();

  return (
    <div className="fixed z-50 top-4 inset-x-auto mx-auto max-w-md w-full bg-white shadow-sm rounded-lg pointer-events-auto flex ">
      <div className="flex w-full items-center gap-4 p-4">
        <span className="text-2xl">👋</span>

        <div className="text-sm font-medium text-gray-900">
          A ride is in process...
        </div>
      </div>

      <div className="flex border-l border-gray-200">
        <button
          className="w-full border border-transparent rounded-none rounded-r-lg p-4 flex items-center justify-center text-sm font-medium text-green-700 hover:bg-green-50"
          onClick={() => router.push(`/group/${groupId}`)}
        >
          Return
        </button>
        <button
          className="w-full border border-transparent rounded-none rounded-r-lg p-4 flex items-center justify-center text-sm font-medium text-red-600 hover:bg-red-50"
          onClick={leave}
        >
          Leave
        </button>
      </div>
      {dialog}
    </div>
  );
};

type JoinGroupModalProps = {
  onClose: () => void;
};

const JoinGroupModal = ({ onClose }: JoinGroupModalProps) => {
  const [groupId, setGroupId] = useState("");
  const joinGroup = useGroupStore((state) => state.joinGroup);
  const router = useRouter();

  const handleJoin = async () => {
    const id = await joinGroup(groupId.trim().toUpperCase());
    if (id) router.push(`/group/${id}`);
  };

  return (
    <Dialog labelledBy="join-group-title" onClose={onClose}>
      <form
        className="flex flex-col items-center gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          handleJoin();
        }}
      >
        <h6 id="join-group-title" className="text-center">
          Join Group
        </h6>
        <Input
          type="text"
          name="groupId"
          aria-label="Group code"
          autoComplete="off"
          required
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          placeholder="Enter Group ID"
        />
        <Button text="Join" type="submit" />
        {/* Last, so the dialog opens with focus on the input */}
        <button
          type="button"
          aria-label="Close"
          className="absolute top-4 right-4 rounded"
          onClick={onClose}
        >
          <X />
        </button>
      </form>
    </Dialog>
  );
};
