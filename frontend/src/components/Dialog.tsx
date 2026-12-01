"use client";
import { useEffect, useRef } from "react";
import AppToaster from "./AppToaster";
import { twMerge } from "tailwind-merge";

// A modal dialog on the native <dialog>: the browser keeps focus inside it
// and closes it on Escape. Focus goes back to where it was on unmount. The
// rest of the page is inert and below the backdrop while it is open, so the
// dialog shows toasts itself. With closeOnBackdrop, a click beside the
// dialog closes it too (only when its content fills it edge to edge, as a
// click on its padding counts as one on the backdrop). A press that starts
// inside, such as selecting text in a field, may end beside it: the click
// then lands on the dialog itself, so only one pressed there counts.
export default function Dialog({
  labelledBy,
  onClose,
  closeOnBackdrop,
  className,
  children,
}: React.PropsWithChildren<{
  labelledBy: string;
  onClose: () => void;
  closeOnBackdrop?: boolean;
  className?: string;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBeside = useRef(false);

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
      onPointerDown={(event) => {
        pressedBeside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const beside = event.target === event.currentTarget;
        if (closeOnBackdrop && beside && pressedBeside.current) {
          event.currentTarget.close();
        }
      }}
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
