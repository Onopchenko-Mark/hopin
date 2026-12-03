"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

const STATUS_TEXT = {
  idle: "",
  copied: "Group code copied",
  failed: "Could not copy the group code",
};

// The group's join code with a button that copies it. The icon turning into
// a check is the visual confirmation, so there is no toast; a hidden status
// line tells screen readers whether the copy worked.
export default function GroupCode({ code }: { code: string }) {
  const [status, setStatus] = useState<keyof typeof STATUS_TEXT>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copied = status === "copied";

  const copy = async () => {
    // Empty first, so a second copy is announced again
    setStatus("idle");
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
    } catch {
      // No clipboard access: the code is on screen to type
      setStatus("failed");
    }
    timer.current = setTimeout(() => setStatus("idle"), 2000);
  };

  return (
    <div className="flex items-center gap-1">
      <span className="font-heading text-2xl font-semibold tracking-widest text-gray-900">
        {code}
      </span>
      <button
        type="button"
        aria-label={copied ? "Group code copied" : "Copy group code"}
        className="p-2 rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900"
        onClick={copy}
      >
        {copied ? (
          <Check aria-hidden className="w-4 h-4 text-green-700" />
        ) : (
          <Copy aria-hidden className="w-4 h-4" />
        )}
      </button>
      <span role="status" className="sr-only">
        {STATUS_TEXT[status]}
      </span>
    </div>
  );
}
