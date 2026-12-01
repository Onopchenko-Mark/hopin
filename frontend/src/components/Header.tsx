"use client";

import { useEffect, useState, useRef } from "react";
import HopinLogo from "./hopin-logo";
import { useUserStore } from "@/stores/UserStore";
import { UserCircle2 } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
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
  const currPath = usePathname();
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

  return (
    <header className="flex flex-row gap-8 items-center justify-between w-full px-10 p-5 relative z-30 md:px-20 md:p-12">
      <HopinLogo />
      {currPath !== "/" && currPath !== "/signup" ? (
        <div className="mb-2 mt-4 ml-auto relative" ref={menuRef}>
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={isMenuOpen}
            aria-controls="account-menu"
            className="flex items-center gap-5 rounded-full"
            onClick={() => setIsMenuOpen((open) => !open)}
          >
            {avatar ? (
              <Image
                src={avatar}
                alt=""
                width={32}
                height={32}
                unoptimized
                className="w-8 h-8 rounded-full"
              />
            ) : (
              <UserCircle2 className="w-8 h-8 text-gray-500" strokeWidth={1} />
            )}
            <span className="whitespace-nowrap hidden md:block">
              {user?.name}
            </span>
            {user?.isSupporter && <SupporterCrown className="w-5 h-5 -ml-3" />}
            <span className="sr-only">Account menu</span>
          </button>

          {isMenuOpen && (
            <div
              id="account-menu"
              className="absolute right-0 top-full z-10 mt-2 w-56 rounded-md bg-white py-1 shadow-lg ring-1 ring-black/5"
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
      ) : null}
    </header>
  );
}
