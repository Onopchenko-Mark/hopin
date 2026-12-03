"use client";
import { CarFront, UserCircle2, X } from "lucide-react";
import { User } from "../../../../../types/user";
import { LocationButton } from "./UserInfo";
import BaseSection from "./BaseSection";
import { useUserStore } from "@/stores/UserStore";
import { confirmTripCancel, useGroupStore } from "@/stores/GroupStore";
import Image from "next/image";
import { avatarSrc } from "@/lib/avatar";
import SupporterCrown from "@/components/SupporterCrown";
import { focusMain } from "@/components/Dialog";

// The pressed button goes away when the role changes, so focus moves to
// <main> instead of falling back to <body> (see focusMain). A button still
// there (the action failed) gets it back, as being disabled meanwhile may
// have dropped it. Not when focus moved on meanwhile.
const refocusAfter = async (
  button: HTMLElement,
  action: () => Promise<unknown>,
) => {
  await action();
  const active = document.activeElement;
  if (active && active !== document.body) return;
  if (button.isConnected) button.focus();
  else focusMain();
};

const DriverSection = ({ driver }: { driver: User | null }) => {
  const user = useUserStore((s) => s.user);

  const isCurrentUser = user?.id === driver?.id;

  return (
    <BaseSection type="driver">
      {/* User Info */}
      {driver ? (
        <DriverInfo driver={driver} isCurrentUser={isCurrentUser} />
      ) : (
        <NoDriver />
      )}
    </BaseSection>
  );
};
export default DriverSection;

const DriverInfo = ({
  driver,
  isCurrentUser,
}: {
  driver: User;
  isCurrentUser: boolean;
}) => {
  const unbecomeDriver = useGroupStore((s) => s.unbecomeDriver);
  const pending = useGroupStore((s) => s.pendingAction !== null);
  const avatar = avatarSrc(driver.avatar);

  return (
    <div className="w-full flex justify-between items-center bg-surface ">
      <div className="flex gap-3 items-center">
        {avatar ? (
          <Image
            src={avatar}
            alt={`${driver.name || "User"}'s avatar`}
            width={32}
            height={32}
            unoptimized
            className="rounded-full shadow-xs w-8 h-8 object-cover"
          />
        ) : (
          <UserCircle2 className="w-8 h-8 text-gray-500" />
        )}
        <div className="flex items-center gap-1.5 text-base text-gray-800">
          {isCurrentUser ? "You" : driver.name}
          {driver.isSupporter && <SupporterCrown />}
        </div>
      </div>
      {/* Interaction Buttons */}
      <div className="flex gap-2 items-center">
        {driver.location && (
          <LocationButton
            location={driver.location}
            name={isCurrentUser ? "You" : driver.name}
          />
        )}
        {/* Button to unassign yourself as the driver */}
        {isCurrentUser && (
          <button
            type="button"
            aria-label="Stop driving"
            className="p-2 btn bg-(image:--button-purple-gradient) disabled:opacity-60 disabled:cursor-not-allowed"
            disabled={pending}
            onClick={async (e) => {
              const button = e.currentTarget;
              const stop = await confirmTripCancel({
                title: "Stop driving?",
                confirmText: "Stop driving",
                cancelText: "Keep driving",
              });
              if (stop) refocusAfter(button, unbecomeDriver);
            }}
          >
            <X className="w-4 h-4 text-white" />
          </button>
        )}
      </div>
    </div>
  );
};

const NoDriver = () => {
  const becomeDriver = useGroupStore((s) => s.becomeDriver);
  const pending = useGroupStore((s) => s.pendingAction !== null);

  return (
    <>
      <div className="w-full text-center text-gray-500 text-sm">
        No driver assigned yet
      </div>
      <button
        type="button"
        className="btn px-4 py-2 text-base text-white bg-(image:--button-purple-gradient) disabled:opacity-60 disabled:cursor-not-allowed"
        disabled={pending}
        onClick={(e) => refocusAfter(e.currentTarget, becomeDriver)}
      >
        <CarFront aria-hidden className="w-4 h-4" />
        Become the driver
      </button>
    </>
  );
};
