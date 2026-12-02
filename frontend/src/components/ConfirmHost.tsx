"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Button from "@/components/buttons/Button";
import Dialog from "@/components/Dialog";
import { answer, dismiss, useQuestion } from "@/lib/confirm";

// Shows the question confirmDialog asks, over whatever is open, the account
// window included. Focus starts on the safe answer, which comes first.
export default function ConfirmHost() {
  const asked = useQuestion((s) => s.asked);
  // A question is about the page or account tab it was asked on: when Back
  // or a redirect leaves it, the answer is no
  const where = `${usePathname()} ${useSearchParams().get("account")}`;
  useEffect(() => dismiss, [where]);
  if (!asked) return null;
  const { id, title, message, confirmText, cancelText, danger } = asked;
  return (
    <Dialog
      key={id}
      labelledBy="confirm-title"
      describedBy="confirm-message"
      onClose={() => answer(id, false)}
      className="w-[calc(100%-2rem)] max-w-sm shadow-xl ring-1 ring-black/5 dark:ring-white/10 backdrop:bg-black/30"
    >
      <div className="flex flex-col gap-4">
        <h2
          id="confirm-title"
          className="text-2xl font-normal leading-(--text-2xl--line-height) tracking-tight"
        >
          {title}
        </h2>
        <p id="confirm-message" className="text-sm text-gray-600">
          {message}
        </p>
        <div className="flex flex-wrap justify-end gap-4">
          <Button
            text={cancelText ?? "Cancel"}
            variant="outline"
            onClick={() => answer(id, false)}
          />
          <Button
            text={confirmText}
            onClick={() => answer(id, true)}
            // A fixed red: the red tokens turn pale in dark mode
            className={
              danger ? "bg-none bg-[#b91c1c] hover:bg-[#991b1b]" : undefined
            }
          />
        </div>
      </div>
    </Dialog>
  );
}
