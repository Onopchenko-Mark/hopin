"use client";
import { useEffect, useRef } from "react";
import AppToaster from "./AppToaster";
import { twMerge } from "tailwind-merge";

// Where focus goes when the button that had it disappears, so it does not
// fall back to <body> and the top of the page. Only a <main> with
// tabIndex={-1} takes it.
export const focusMain = () =>
  document.querySelector<HTMLElement>("main")?.focus();

// Runs action for the pressed button. If that button goes away meanwhile
// (say a role changed), focus moves to <main> (see focusMain); a button still
// there (the action failed) gets it back, as being disabled meanwhile may
// have dropped it. Not when focus moved on meanwhile.
export const refocusAfter = async (
  button: HTMLElement,
  action: () => Promise<unknown>,
) => {
  await action();
  const active = document.activeElement;
  if (active && active !== document.body) return;
  if (button.isConnected) button.focus();
  else focusMain();
};

// A modal dialog on the native <dialog>: the browser keeps focus inside it
// and closes it on Escape. Focus goes back to where it was on unmount, or
// to the page's <main> when that element is gone (see focusMain). The
// rest of the page is inert and below the backdrop while it is open, so the
// dialog shows toasts itself. With closeOnBackdrop, a click beside the
// dialog closes it too (only when its content fills it edge to edge, as a
// click on its padding counts as one on the backdrop). A press that starts
// inside, such as selecting text in a field, may end beside it: the click
// then lands on the dialog itself, so only one pressed there counts.
// With mayClose, Escape and the backdrop close only once it agrees, which
// may take a question to the user (see confirmDialog).
export default function Dialog({
  labelledBy,
  describedBy,
  onClose,
  mayClose,
  closeOnBackdrop,
  className,
  children,
}: React.PropsWithChildren<{
  labelledBy: string;
  describedBy?: string;
  onClose: () => void;
  mayClose?: () => boolean | Promise<boolean>;
  closeOnBackdrop?: boolean;
  className?: string;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBeside = useRef(false);
  // Where focus was when a close that could not be held back still needs
  // asking
  const reopen = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => {
      if (opener?.isConnected) opener.focus();
      else focusMain();
    };
  }, []);

  const tryClose = async (dialog: HTMLDialogElement) => {
    if (await (mayClose?.() ?? true)) dialog.close();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      // Escape waits for mayClose: a prevented keydown closes nothing
      onKeyDown={(event) => {
        if (!mayClose || event.key !== "Escape") return;
        event.preventDefault();
        tryClose(event.currentTarget);
      }}
      // Other close requests, such as Android's back gesture. One the
      // browser does not let us hold back closes the dialog, which then
      // opens again as it was and asks.
      onCancel={(event) => {
        if (!mayClose) return;
        if (!event.cancelable) {
          reopen.current = document.activeElement as HTMLElement;
          return;
        }
        event.preventDefault();
        tryClose(event.currentTarget);
      }}
      onClose={(event) => {
        if (!reopen.current) return onClose();
        event.currentTarget.showModal();
        reopen.current.focus();
        reopen.current = null;
        tryClose(event.currentTarget);
      }}
      onPointerDown={(event) => {
        pressedBeside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const beside = event.target === event.currentTarget;
        if (closeOnBackdrop && beside && pressedBeside.current) {
          tryClose(event.currentTarget);
        }
      }}
      className={twMerge(
        "m-auto bg-surface p-6 rounded-lg shadow-lg backdrop:bg-black/30 backdrop:backdrop-blur-sm",
        className,
      )}
    >
      {children}
      <AppToaster belowBanner={false} />
    </dialog>
  );
}
