"use client";

import { useState } from "react";
import { getSession, signIn } from "next-auth/react";
import { setCachedSession } from "@/lib/apis/api";
import { groupApi } from "@/lib/apis/groupAPI";

// Signs in as a new demo visitor and opens their ready-made group
export default function DemoButton() {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  const start = async () => {
    setStarting(true);
    setError("");
    try {
      const res = await signIn("demo", { redirect: false });
      if (!res?.ok || res.error) {
        throw new Error(res?.error || "Failed to start the demo");
      }
      setCachedSession(await getSession());
      const group = await groupApi.getUserGroup().catch(() => undefined);
      window.location.href = group ? `/group/${group.id}` : "/home";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start the demo");
      setStarting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className="rounded-lg px-6 py-3 text-lg bg-orange-600 text-white font-semibold shadow-md enabled:hover:brightness-90 disabled:opacity-60"
        onClick={start}
        disabled={starting}
      >
        {starting ? "Starting the demo..." : "Try the demo"}
      </button>
      <p className="text-sm text-gray-600 text-center">
        No sign-up: drive a ready-made group in Toronto. The demo is deleted
        after 24 hours.
      </p>
      {error && (
        <p role="alert" className="text-red-600 text-sm text-center">
          {error}
        </p>
      )}
    </div>
  );
}
