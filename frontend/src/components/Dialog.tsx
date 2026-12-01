"use client";
import { useEffect, useRef } from "react";
import AppToaster from "./AppToaster";
import { twMerge } from "tailwind-merge";

// A modal dialog on the native <dialog>: the browser keeps focus inside it
// and closes it on Escape. Focus goes back to where it was on unmount. The
// rest of the page is inert and below the backdrop while it is open, so the
// dialog shows toasts itself.
export default function Dialog({
  labelledBy,
  onClose,
  className,
  children,
}: React.PropsWithChildren<{
  labelledBy: string;
  onClose: () => void;
  className?: string;
}>) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => opener?.focus();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onClose={onClose}
      className={twMerge(
        "m-auto bg-surface p-6 rounded-lg shadow-lg backdrop:bg-gray-800/10 backdrop:backdrop-blur-sm",
        className,
      )}
    >
      {children}
      <AppToaster />
    </dialog>
  );
}
