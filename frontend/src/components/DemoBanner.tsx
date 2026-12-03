"use client";

import { useUserStore } from "@/stores/UserStore";

// Says that a demo visitor's account is temporary and how to get a real one
export default function DemoBanner() {
  const expiresAt = useUserStore((s) => s.user?.demoExpiresAt);
  const signOut = useUserStore((s) => s.signOut);
  // Deleting the demo takes a moment
  const ending = useUserStore((s) => s.signingOut);
  if (!expiresAt) return null;

  const when = new Date(expiresAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div
      role="status"
      className="relative z-40 w-full bg-orange-100 text-orange-950 text-sm text-center px-4 py-2"
    >
      {/* The date is mid-sentence: some locales end it in a period ("p.m.") */}
      This is a demo account. On {when} it and everything in it will be deleted.{" "}
      <button
        type="button"
        className="font-semibold underline underline-offset-2 hover:text-orange-700 disabled:cursor-wait disabled:no-underline disabled:opacity-60"
        disabled={ending}
        aria-busy={ending}
        onClick={() => signOut("/signup")}
      >
        {ending ? "Ending the demo..." : "End the demo and sign up"}
      </button>
    </div>
  );
}
