import { useEffect, useState } from "react";
import { Coordinates } from "@/types/location";

// Smaller moves are GPS jitter, not worth a request and a map update
const MIN_MOVE_METERS = 15;

const metersBetween = (a: Coordinates, b: Coordinates) => {
  const rad = Math.PI / 180;
  const x =
    (b.longitude - a.longitude) *
    rad *
    Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = (b.latitude - a.latitude) * rad;
  return Math.hypot(x, y) * 6_371_000;
};

// Earlier versions kept the last position in the browser under this key
export const forgetStoredLocation = () => {
  try {
    localStorage.removeItem("location");
  } catch {}
};

// The device's position, updated only when it moves at least MIN_MOVE_METERS.
// Only positions the browser reports while the page is open count: none is
// kept for later, as one from an earlier visit would be sent as current.
// Until enabled the browser is not asked, so it shows no permission prompt.
// error says why there is no position, until one arrives.
export type LocationError = "denied" | "unavailable" | "unsupported";
export default function useLocation(enabled = true) {
  const [location, setLocation] = useState<Coordinates | null>(null);
  const [error, setError] = useState<LocationError | null>(null);

  useEffect(forgetStoredLocation, []);

  useEffect(() => {
    if (!enabled) return;
    if (!navigator.geolocation) {
      setError("unsupported");
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      ({ coords: { latitude, longitude } }) => {
        const coords = { latitude, longitude };
        setError(null);
        setLocation((prev) =>
          prev && metersBetween(prev, coords) < MIN_MOVE_METERS ? prev : coords,
        );
      },
      (err) => {
        console.warn("watchPosition error:", err);
        // No timeout is set, so the only other code is 2: unavailable
        setError(err.code === 1 ? "denied" : "unavailable");
      },
      {
        enableHighAccuracy: true,
      },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [enabled]);

  return { location, error };
}
