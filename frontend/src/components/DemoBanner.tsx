"use client";

import { useLayoutEffect, useRef } from "react";
import { useUserStore } from "@/stores/UserStore";
import { formatDate } from "@/lib/dates";

// Says that a demo visitor's account is temporary and how to get a real one,
// and what to try meanwhile
export default function DemoBanner() {
  const expiresAt = useUserStore((s) => s.user?.demoExpiresAt);
  const signOut = useUserStore((s) => s.signOut);
  // Deleting the demo takes a moment
  const ending = useUserStore((s) => s.signingOut);
  const ref = useRef<HTMLDivElement>(null);

  // The banner pushes the header down, so AppToaster reads its height to
  // keep toasts below the header
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const update = () =>
      root.style.setProperty("--demo-banner-height", `${el.offsetHeight}px`);
    update();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--demo-banner-height");
    };
  }, [expiresAt]);

  if (!expiresAt) return null;

  return (
    <div
      ref={ref}
      role="status"
      className="relative z-40 w-full bg-orange-100 text-orange-950 text-sm text-center px-4 py-2"
    >
      {/* No period after the date, because its "p.m." already ends in one */}
      This is a demo account. On {formatDate(expiresAt)} it and everything in it
      will be deleted.{" "}
      <button
        type="button"
        className="font-semibold underline underline-offset-2 hover:text-orange-700 disabled:cursor-wait disabled:no-underline disabled:opacity-60"
        disabled={ending}
        aria-busy={ending}
        onClick={() => signOut("/signup")}
      >
        {ending ? "Ending the demo..." : "End the demo and sign up"}
      </button>
      <span className="block">
        Try it: drag a stop to reorder, update the route, then start and finish
        the trip to see the fare split.
      </span>
    </div>
  );
}
