"use client";
import { User } from "../../../../../types/user";
import { MapPin, UserCircle2 } from "lucide-react";
import { Coordinates } from "../../../../../types/location";
import toast from "react-hot-toast";
import { useUserStore } from "@/stores/UserStore";
import { centerOnLocation } from "@/stores/MapStore";
import Image from "next/image";
import { avatarSrc } from "@/lib/avatar";
import SupporterCrown from "@/components/SupporterCrown";
import RemoveMemberButton from "./RemoveMemberButton";

// subtitle goes under the name, or noLocation (what a missing location means
// there) when the member has none; removable offers the owner a Remove
// button (in the member list only)
const UserInfo = ({
  user,
  subtitle,
  noLocation = "Location not shared",
  removable = false,
}: {
  user: User | null;
  subtitle?: string;
  noLocation?: string;
  removable?: boolean;
}) => {
  const curUser = useUserStore((s) => s.user);

  if (!user) return null;

  const isCurrentUser = curUser?.id === user.id;
  const displayName = isCurrentUser ? "You" : user.name || "Guest";
  const avatar = avatarSrc(user.avatar);
  const note = user.location ? subtitle : noLocation;

  return (
    <div className="w-full flex justify-between items-center">
      <div className="flex gap-3 items-center">
        {avatar ? (
          <Image
            src={avatar}
            alt={`${user.name || "User"}'s avatar`}
            width={32}
            height={32}
            unoptimized
            className="rounded-full shadow-xs w-8 h-8 object-cover"
          />
        ) : (
          <UserCircle2 className="w-8 h-8 text-gray-500" />
        )}
        <div className="flex flex-col items-start min-w-0">
          <div className="flex items-center gap-1.5 text-base text-gray-800">
            {displayName}
            {user.isSupporter && <SupporterCrown />}
          </div>
          {note && <div className="label text-gray-500">{note}</div>}
        </div>
      </div>
      <div className="flex gap-2 items-center">
        <LocationButton location={user.location} name={displayName} />
        {removable && <RemoveMemberButton member={user} />}
      </div>
    </div>
  );
};

export default UserInfo;

type LocationButtonProps = {
  location: Coordinates | null | undefined;
  // Who is shown, for the button's accessible name
  name: string;
};

export const LocationButton = ({ location, name }: LocationButtonProps) => {
  const onLocationClick = () => {
    if (!location) {
      toast.error("Location is not available.");
      return;
    }
    centerOnLocation(location);
  };

  return (
    location && (
      <button
        type="button"
        aria-label={
          name === "You" ? "Show you on the map" : `Show ${name} on the map`
        }
        className="p-2 btn bg-(image:--button-orange-gradient) hover:brightness-90"
        onClick={onLocationClick}
      >
        <MapPin className="w-4 h-4 text-white" />
      </button>
    )
  );
};
