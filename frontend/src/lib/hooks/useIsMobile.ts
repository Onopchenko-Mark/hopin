import { useSyncExternalStore } from "react";

// Below Tailwind's md breakpoint. Read synchronously, so a page that mounts
// on a phone never renders the desktop layout first.
const query = "(max-width: 767px)";

const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

export function useIsMobile() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
