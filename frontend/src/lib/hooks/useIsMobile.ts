import { useSyncExternalStore } from "react";

// Below Tailwind's md breakpoint: the exact complement of md's
// (width >= 48rem), so at a fractional width such as 767.5px one of the two
// still holds. Read synchronously, so a page that mounts on a phone never
// renders the desktop layout first.
export const MOBILE_QUERY = "(width < 48rem)";

const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

export function useIsMobile() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
}
