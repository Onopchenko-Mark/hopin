"use client";

import { useSearchParams } from "next/navigation";
import { STRIPE_ENABLED } from "@/lib/flags";
import { confirmDialog } from "@/lib/confirm";

// The account modal floats over whatever page is open. Which tab it shows
// lives in the URL (?account=trips&trip=<id>), so a link, a toast or the
// return from Stripe can open it, and Back closes it.
const TABS = ["profile", "trips", "appearance", "donate", "privacy"] as const;
export type AccountTab = (typeof TABS)[number];

// Without Stripe there is no way to donate
const exists = (tab: string): tab is AccountTab =>
  (TABS as readonly string[]).includes(tab) &&
  (tab !== "donate" || STRIPE_ENABLED);

const TAB = "account";
const TRIP = "trip";
// Only on the way back from Stripe Checkout
const DONATION = "donation";

// Opening adds a history entry, marked in its state, which closing then
// steps back over instead of leaving a duplicate of the page behind. The
// mark goes with the entry, so it holds after a reload or Back and Forward.
// Next.js keeps it, and picks up these calls: useSearchParams changes,
// nothing reloads.
const write = (change: (params: URLSearchParams) => void, push = false) => {
  const url = new URL(window.location.href);
  change(url.searchParams);
  if (push) window.history.pushState({ account: true }, "", url);
  else window.history.replaceState({ account: opened() }, "", url);
};
const opened = () => window.history.state?.account === true;

// A tab with unsaved changes (the profile form) says so here, and leaving
// it inside the app (closing the modal, another tab, signing out) asks
// first. Back is not asked: the URL has already changed by then.
let unsaved = false;
export const setUnsavedChanges = (value: boolean) => {
  unsaved = value;
};
// True right away when nothing is unsaved, else asks whether to discard it
export const mayLeave = (): true | Promise<boolean> =>
  !unsaved ||
  confirmDialog({
    title: "Discard unsaved changes?",
    message: "Your profile changes have not been saved.",
    confirmText: "Discard",
    cancelText: "Keep editing",
    danger: true,
  });

// Opens the modal on a tab, or moves it there when it is open. Only a
// question waits; anything else changes the URL at once.
export const openAccount = (tab: AccountTab = "profile", tripId?: string) => {
  const current = new URLSearchParams(window.location.search).get(TAB);
  const go = () =>
    write((params) => {
      params.set(TAB, tab);
      if (tripId) params.set(TRIP, tripId);
      else params.delete(TRIP);
      if (tab !== "donate") params.delete(DONATION);
    }, !new URLSearchParams(window.location.search).has(TAB));
  const ok = current === tab || mayLeave();
  if (ok === true) go();
  else ok.then((yes) => yes && go());
};

export const closeAccount = () => {
  if (opened()) window.history.back();
  else
    write((params) => [TAB, TRIP, DONATION].forEach((p) => params.delete(p)));
};

// The open tab, or null when the modal is closed. A tab that does not exist
// (or is switched off) shows the profile.
export const useAccountTab = () => {
  const params = useSearchParams();
  const tab = params.get(TAB);
  if (tab === null) return { tab: null, tripId: null };
  return {
    tab: exists(tab) ? tab : ("profile" as const),
    tripId: params.get(TRIP),
  };
};
