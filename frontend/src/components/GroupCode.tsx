"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";

// The group's join code with a button that copies it. The icon turning into
// a check is the confirmation, so there is no toast.
export default function GroupCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard access: the code is on screen to type
    }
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
    </div>
  );
}
