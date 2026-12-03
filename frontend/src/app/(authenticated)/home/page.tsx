"use client";
import dynamic from "next/dynamic";
import Button from "@/components/buttons/Button";
import Input from "@/components/inputs/Input";
import { useGroupStore } from "@/stores/GroupStore";
import { Loader, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLeaveGroup } from "@/components/LeaveGroupDialog";
import Dialog from "@/components/Dialog";
import { Group } from "@/types/user";

// mapbox-gl is large and needs the browser, so it loads with this page only
const Map = dynamic(() => import("@/components/Map"), { ssr: false });

export default function HomePage() {
  const { group, loadingGroup, createGroup } = useGroupStore();
  const router = useRouter();
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [creating, setCreating] = useState(false);

  // One group per click: a second request would fail as already in a group
  const handleCreateGroup = async () => {
    if (creating) return;
    setCreating(true);
    const id = await createGroup();
    if (id) router.push(`/group/${id}`);
    else setCreating(false);
  };

  return (
    // Takes focus when the button that had it goes away (see focusMain)
    <main
      tabIndex={-1}
      className="relative w-full flex-1 min-h-0 p-0 outline-none"
    >
      <Map />
      {/* A card over the bottom of the map, the same on every screen size,
          above the map's logo and attribution */}
      <div className="absolute inset-x-4 bottom-10 z-10 flex justify-center pointer-events-none">
        <div className="pointer-events-auto w-full max-w-md bg-surface rounded-xl shadow-md p-5">
          {group ? (
            <InGroupCard group={group} />
          ) : loadingGroup ? (
            <GroupLoadingCard />
          ) : (
            <div className="flex flex-col gap-4">
              <div>
                <h1 className="font-heading text-xl font-semibold tracking-tight text-gray-900">
                  Share a ride
                </h1>
                <p className="font-body text-base text-gray-600">
                  Start a group and share its code, or join a friend&apos;s.
                </p>
              </div>
              <div className="flex gap-3">
                <Button
                  text={creating ? "Creating..." : "Create group"}
                  className="flex-1 px-4 disabled:opacity-60 disabled:cursor-not-allowed"
                  onClick={handleCreateGroup}
                  disabled={creating}
                />
                <Button
                  text="Join group"
                  variant="outline"
                  className="flex-1 px-4"
                  onClick={() => setShowJoinModal(true)}
                />
              </div>
            </div>
          )}
        </div>
      </div>
      {showJoinModal && (
        <JoinGroupModal onClose={() => setShowJoinModal(false)} />
      )}
    </main>
  );
}

// Shown until the user's group is known, so nobody already in one is offered
// to create or join one
const GroupLoadingCard = () => (
  <div role="status" className="flex items-center gap-3 text-gray-500">
    <Loader aria-hidden className="animate-spin" size={20} />
    <span className="font-body text-base">Loading your group...</span>
  </div>
);

// Someone already in a group goes back to it from here, or leaves it
const InGroupCard = ({ group }: { group: Group }) => {
  const { leave, dialog, busy } = useLeaveGroup();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-heading text-xl font-semibold tracking-tight text-gray-900">
          You&apos;re in group {group.joinCode}
        </h1>
        <p className="font-body text-base text-gray-600">
          A group is one ride. Leave it to start or join another.
        </p>
      </div>
      <div className="flex gap-3">
        <Button
          text="Back to group"
          href={`/group/${group.id}`}
          className="flex-1 px-4"
        />
        <Button
          text="Leave"
          variant="outline"
          className="flex-1 px-4 disabled:opacity-60 disabled:cursor-not-allowed"
          onClick={leave}
          disabled={busy}
        />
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
  const [joining, setJoining] = useState(false);

  const handleJoin = async () => {
    if (joining) return;
    setJoining(true);
    const id = await joinGroup(groupId.trim().toUpperCase());
    if (id) router.push(`/group/${id}`);
    else setJoining(false);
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
        <h2
          id="join-group-title"
          className="text-2xl font-semibold tracking-tight"
        >
          Join a group
        </h2>
        <Input
          type="text"
          name="groupId"
          aria-label="Group code"
          autoComplete="off"
          required
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          placeholder="Group code"
        />
        <Button
          text={joining ? "Joining..." : "Join"}
          type="submit"
          className="disabled:opacity-60 disabled:cursor-not-allowed"
          disabled={joining}
        />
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
