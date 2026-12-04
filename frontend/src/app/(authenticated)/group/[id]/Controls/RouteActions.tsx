import { useEffect, useRef } from "react";
import { RefreshCcw as RefreshIcon } from "lucide-react";
import Button from "@/components/buttons/Button";
import { focusMain } from "@/components/Dialog";
import StartTripButton from "../Trip/StartTripButton";

// The driver's next step with the route, kept below the scrolling list so it
// is always in view: update the route to match the list, or start the trip
export default function RouteActions({
  canUpdate,
  updating,
  update,
  hasTrip,
  hasRoute,
}: {
  canUpdate: boolean;
  updating: boolean;
  update: () => void;
  hasTrip: boolean;
  hasRoute: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Stays set when the focused button is removed, because that fires no blur
  const hadFocus = useRef(false);
  const shown = canUpdate
    ? updating
      ? "updating"
      : "update"
    : hasTrip
      ? "none"
      : hasRoute
        ? "start"
        : "hint";

  // When the focused action gives way to another, focus moves to the new one
  // instead of <body>, or to <main> when there is none. A disabled button
  // leaves focus on the box, as browsers move it off the button anyway.
  useEffect(() => {
    const el = box.current;
    if (!hadFocus.current || !el) return;
    const at = document.activeElement;
    if (at !== el && el.contains(at)) return;
    if (button.current && !button.current.disabled) button.current.focus();
    else if (button.current) el.focus();
    else {
      hadFocus.current = false;
      focusMain();
    }
  }, [shown]);

  return (
    <div
      ref={box}
      tabIndex={-1}
      onFocus={() => (hadFocus.current = true)}
      onBlur={(e) => {
        // Chrome blurs a button once it is disabled, which is not the user
        // leaving, so focus still moves on once the update is saved
        if (
          !e.currentTarget.contains(e.relatedTarget) &&
          !e.target.matches(":disabled")
        ) {
          hadFocus.current = false;
        }
      }}
      className="shrink-0 flex flex-col items-center px-3 py-3 border-t border-gray-200 outline-none empty:hidden"
    >
      {shown === "update" || shown === "updating" ? (
        <Button
          ref={button}
          text={updating ? "Updating route..." : "Update route"}
          Icon={RefreshIcon}
          className="px-5 py-2 text-base"
          disabled={updating}
          onClick={update}
        />
      ) : shown === "start" ? (
        <StartTripButton ref={button} />
      ) : (
        shown === "hint" && (
          <p className="text-sm text-gray-600 text-center">
            The route is made once riders share where they are.
          </p>
        )
      )}
    </div>
  );
}
