"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import clsx from "clsx";
import { twMerge } from "tailwind-merge";
import {
  HeartHandshake,
  LogOut,
  Route,
  ShieldCheck,
  SunMoon,
  UserCircle2,
  UserRound,
  X,
} from "lucide-react";
import Dialog from "@/components/Dialog";
import PrivacyPolicy from "@/components/PrivacyPolicy";
import SupporterCrown from "@/components/SupporterCrown";
import { avatarSrc } from "@/lib/avatar";
import { STRIPE_ENABLED } from "@/lib/flags";
import {
  AccountTab,
  closeAccount,
  mayLeave,
  openAccount,
  useAccountTab,
} from "@/lib/accountModal";
import { useUserStore } from "@/stores/UserStore";
import ProfileTab from "./ProfileTab";
import TripsTab from "./TripsTab";
import TripDetail from "./TripDetail";
import ThemePicker from "./ThemePicker";
import DonateTab from "./DonateTab";

const TABS: { id: AccountTab; label: string; Icon: typeof X }[] = [
  { id: "profile", label: "Profile", Icon: UserRound },
  { id: "trips", label: "Trips", Icon: Route },
  { id: "appearance", label: "Appearance", Icon: SunMoon },
  ...(STRIPE_ENABLED
    ? [{ id: "donate" as const, label: "Support HopIn", Icon: HeartHandshake }]
    : []),
  { id: "privacy", label: "Privacy", Icon: ShieldCheck },
];

// Mounted on every signed-in page, shown while the URL names a tab
export default function AccountModal() {
  const { tab, tripId } = useAccountTab();
  return (
    tab && (
      <>
        {/* React puts it in the head, ahead of the page's own title */}
        <title>Account | HopIn</title>
        <AccountDialog tab={tab} tripId={tripId} />
      </>
    )
  );
}

// Menus on the left (a row of tabs on phones), the chosen one on the right
function AccountDialog({
  tab,
  tripId,
}: {
  tab: AccountTab;
  tripId: string | null;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const { label } = TABS.find((t) => t.id === tab)!;

  // Each tab, and each trip, starts at its top
  useEffect(() => {
    pane.current?.scrollTo(0, 0);
  }, [tab, tripId]);

  // Focus starts on the open tab rather than the first one
  useEffect(() => {
    nav.current?.querySelector<HTMLElement>("[aria-current]")?.focus();
  }, []);

  // On phones the tabs are a row that scrolls sideways with no scrollbar,
  // so an edge with more tabs beyond it fades out
  const [more, setMore] = useState({ start: false, end: false });
  const measure = useCallback(() => {
    const el = nav.current!;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((m) => (m.start === start && m.end === end ? m : { start, end }));
  }, []);
  useEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(nav.current!);
    return () => observer.disconnect();
  }, [measure]);
  const fade = `linear-gradient(to right, ${more.start ? "transparent, #000 2rem" : "#000"}, ${more.end ? "#000 calc(100% - 2rem), transparent" : "#000"})`;

  return (
    <Dialog
      labelledBy="account-title"
      onClose={closeAccount}
      mayClose={mayLeave}
      closeOnBackdrop
      className={clsx(
        "p-0 overflow-hidden rounded-2xl shadow-xl ring-1 ring-black/5 dark:ring-white/10 max-w-none max-h-none",
        "w-[min(58rem,calc(100vw-1.5rem))] h-[min(42rem,calc(100dvh-1.5rem))]",
        "backdrop:bg-black/50 backdrop:backdrop-blur-[6px]",
        // Rises into place when it opens, unless motion is reduced
        "transition-[opacity,translate] duration-200 ease-out starting:opacity-0 starting:translate-y-3 motion-reduce:transition-none",
      )}
    >
      <div className="flex h-full flex-col md:flex-row">
        {/* On short wide screens the menu scrolls on its own */}
        <aside className="shrink-0 flex flex-col gap-2 border-b border-gray-200 bg-gray-100 pt-4 dark:bg-gray-50 md:min-h-0 md:w-60 md:gap-6 md:overflow-y-auto md:border-b-0 md:border-r md:p-4 md:pt-6">
          {/* On phones Sign out sits here, not at the end of the tab row */}
          <div className="flex items-center justify-between gap-2 pr-3 md:pr-0">
            <Identity />
            <SignOutButton className="md:hidden" />
          </div>
          <nav
            ref={nav}
            aria-label="Account"
            onScroll={measure}
            data-more-start={more.start || undefined}
            data-more-end={more.end || undefined}
            style={
              more.start || more.end
                ? { maskImage: fade, WebkitMaskImage: fade }
                : undefined
            }
            className="flex flex-1 scroll-px-8 gap-1 overflow-x-auto px-3 pb-3 pt-1 scrollbar-hidden md:flex-col md:overflow-visible md:p-0"
          >
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={id === tab ? "page" : undefined}
                onClick={() => openAccount(id)}
                className={clsx(
                  "relative flex shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 font-body text-base",
                  id === tab
                    ? "bg-surface font-semibold text-gray-900 shadow-xs md:before:absolute md:before:inset-y-2 md:before:left-0 md:before:w-[3px] md:before:rounded-full md:before:bg-orange-600"
                    : "text-gray-600 hover:bg-surface/60 hover:text-gray-900",
                )}
              >
                <Icon
                  aria-hidden
                  className={clsx(
                    "h-5 w-5",
                    id === tab ? "text-orange-600" : "text-gray-500",
                  )}
                />
                {label}
              </button>
            ))}
            <SignOutButton className="hidden md:flex md:mt-auto" />
          </nav>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
          <header className="flex items-center justify-between gap-4 px-5 pb-3 pt-4 md:px-8 md:pt-6">
            <h2
              id="account-title"
              className="font-heading text-2xl font-semibold tracking-tight text-gray-900"
            >
              {label}
            </h2>
            {/* Closes the dialog like Escape does, so its close event is
                the one way out and a double click steps back only once */}
            <button
              type="button"
              aria-label="Close"
              onClick={async (event) => {
                const dialog = event.currentTarget.closest("dialog");
                if (await mayLeave()) dialog?.close();
              }}
              className="-mr-2 rounded-full p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            >
              <X aria-hidden className="h-5 w-5" />
            </button>
          </header>
          <div
            ref={pane}
            className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 md:px-8"
          >
            {tab === "profile" && <ProfileTab />}
            {tab === "trips" &&
              (tripId ? <TripDetail id={tripId} /> : <TripsTab />)}
            {tab === "appearance" && <ThemePicker />}
            {tab === "donate" && <DonateTab />}
            {tab === "privacy" && <PrivacyPolicy nested />}
          </div>
        </section>
      </div>
    </Dialog>
  );
}

function SignOutButton({ className }: { className?: string }) {
  const signOut = useUserStore((s) => s.signOut);
  const signingOut = useUserStore((s) => s.signingOut);
  return (
    <button
      type="button"
      onClick={async () => (await mayLeave()) && signOut()}
      disabled={signingOut}
      aria-busy={signingOut}
      className={twMerge(
        "flex shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 font-body text-base text-gray-600 hover:bg-surface/60 hover:text-red-700 disabled:cursor-wait disabled:opacity-60",
        className,
      )}
    >
      <LogOut aria-hidden className="h-5 w-5 text-gray-500" />
      {signingOut ? "Signing out..." : "Sign out"}
    </button>
  );
}

// Who is signed in. The ring around the picture is the color the user's
// marker has on the map.
function Identity() {
  const user = useUserStore((s) => s.user);
  const avatar = avatarSrc(user?.avatar);
  if (!user) return null;
  return (
    <div className="flex min-w-0 items-center gap-3 px-4 md:px-2">
      <div
        className="shrink-0 rounded-full p-0.5"
        style={{ boxShadow: `0 0 0 3px ${user.color}` }}
        title="Your color on the map"
      >
        {avatar ? (
          <Image
            src={avatar}
            alt=""
            width={40}
            height={40}
            unoptimized
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          <UserCircle2
            aria-hidden
            className="h-10 w-10 text-gray-500"
            strokeWidth={1}
          />
        )}
      </div>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 font-heading text-base font-semibold text-gray-900">
          <span className="truncate">{user.name}</span>
          {user.isSupporter && <SupporterCrown className="h-4 w-4" />}
        </p>
        <p className="truncate font-body text-sm text-gray-600">
          {user.demoExpiresAt ? "Demo account" : user.email}
        </p>
      </div>
    </div>
  );
}
