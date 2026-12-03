"use client";

import HopinLogo from "./hopin-logo";
import { useUserStore } from "@/stores/UserStore";
import { UserCircle2 } from "lucide-react";
import Image from "next/image";
import { avatarSrc } from "@/lib/avatar";
import { openAccount } from "@/lib/accountModal";
import SupporterCrown from "./SupporterCrown";

// One slim bar on every signed-in page; maps fill the space below it. The
// profile button opens the account modal over the page.
export default function Header() {
  const user = useUserStore((state) => state.user);
  const avatar = avatarSrc(user?.avatar);

  return (
    <header className="relative z-30 w-full h-14 shrink-0 flex items-center justify-between gap-4 px-4 bg-surface border-b border-gray-200 md:px-8">
      <HopinLogo />
      <button
        type="button"
        aria-haspopup="dialog"
        className="flex min-w-0 items-center gap-2 rounded-full p-1 pr-2 text-gray-800 hover:bg-gray-100 md:pr-3"
        onClick={() => openAccount()}
      >
        {avatar ? (
          <Image
            src={avatar}
            alt=""
            width={32}
            height={32}
            unoptimized
            className="w-8 h-8 rounded-full object-cover"
          />
        ) : (
          <UserCircle2 className="w-8 h-8 text-gray-500" strokeWidth={1} />
        )}
        <span
          title={user?.name}
          className="truncate font-body text-base hidden md:block max-w-[14rem] lg:max-w-xs"
        >
          {user?.name}
        </span>
        {user?.isSupporter && <SupporterCrown className="w-5 h-5 -ml-1" />}
        <span className="sr-only">Account</span>
      </button>
    </header>
  );
}
