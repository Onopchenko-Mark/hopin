"use client";

import { useEffect, useState, useRef } from "react";
import HopinLogo from "./hopin-logo";
import { useUserStore } from "@/stores/UserStore";
import { ChevronDown, UserCircle2 } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { avatarSrc } from "@/lib/avatar";
import SupporterCrown from "./SupporterCrown";

const menuItem =
  "block w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100";

export default function Header() {
  const user = useUserStore((state) => state.user);
  const signOut = useUserStore((state) => state.signOut);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const avatar = avatarSrc(user?.avatar);

  // An open menu closes on a click or focus elsewhere, and on Escape, which
  // also returns focus to its button
  useEffect(() => {
    if (!isMenuOpen) return;
    const onOutside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsMenuOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("focusin", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("focusin", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isMenuOpen]);

  // One slim bar on every signed-in page; maps fill the space below it
  return (
    <header className="relative z-30 w-full h-14 shrink-0 flex items-center justify-between gap-4 px-4 bg-surface border-b border-gray-200 md:px-8">
      <HopinLogo />
      <div className="relative" ref={menuRef}>
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={isMenuOpen}
          aria-controls="account-menu"
          className="flex items-center gap-2 rounded-full p-1 pr-2 text-gray-800 hover:bg-gray-100"
          onClick={() => setIsMenuOpen((open) => !open)}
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
          <span className="whitespace-nowrap font-body text-base hidden md:block">
            {user?.name}
          </span>
          {user?.isSupporter && <SupporterCrown className="w-5 h-5 -ml-1" />}
          <ChevronDown aria-hidden className="w-4 h-4 text-gray-500" />
          <span className="sr-only">Account menu</span>
        </button>

        {isMenuOpen && (
          <div
            id="account-menu"
            className="absolute right-0 top-full z-10 mt-2 w-56 rounded-xl bg-surface py-1 shadow-md ring-1 ring-black/5"
          >
            <Link
              href="/account"
              className={menuItem}
              onClick={() => setIsMenuOpen(false)}
            >
              Account
            </Link>
            <Link
              href="/account/trips"
              className={menuItem}
              onClick={() => setIsMenuOpen(false)}
            >
              Trips
            </Link>
            <Link
              href="/privacy"
              className={menuItem}
              onClick={() => setIsMenuOpen(false)}
            >
              Privacy
            </Link>
            <button
              type="button"
              className={menuItem}
              onClick={() => {
                setIsMenuOpen(false);
                signOut();
              }}
            >
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
