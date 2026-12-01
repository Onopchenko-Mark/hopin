import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { updateDriverHeading } from "@/stores/GroupStore";
import { useSocketStore } from "@/stores/SocketStore";
import { useUserStore } from "@/stores/UserStore";
import { SocketEvents } from "@/lib/socketEvents";
import { Coordinates } from "@/types/location";

type CompassEvent = DeviceOrientationEvent & {
  webkitCompassHeading?: number; // iOS: degrees clockwise from north
};

// iOS 13+ only hands out orientation events after this is called from a tap
type OrientationEventClass = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<PermissionState>;
};

// Matches the server's rate limit, which drops anything more frequent
const MIN_INTERVAL_MS = 250;
// Smaller turns are sensor noise
const MIN_TURN_DEGREES = 3;
// An unchanged heading is still resent this often, so members who open the
// map later, or after a heading was lost, see where the car points
const RESEND_MS = 3000;
// Without a compass reading for this long, the course is used instead
const COMPASS_STALE_MS = 5000;

const normalize = (degrees: number) => ((degrees % 360) + 360) % 360;

// Degrees clockwise from north of the course from a to b. Good enough over
// the short hops between two location updates.
const courseBetween = (a: Coordinates, b: Coordinates) => {
  const rad = Math.PI / 180;
  const x =
    (b.longitude - a.longitude) *
    Math.cos(((a.latitude + b.latitude) / 2) * rad);
  const y = b.latitude - a.latitude;
  return normalize(Math.atan2(x, y) / rad);
};

// The compass heading in an orientation event, or null if it has none
const compassHeading = (event: CompassEvent) => {
  const ios = event.webkitCompassHeading;
  if (typeof ios === "number" && ios >= 0) return normalize(ios);
  // Elsewhere alpha grows counterclockwise, and is only tied to north when
  // the event is absolute
  if (event.absolute && typeof event.alpha === "number") {
    return normalize(360 - event.alpha);
  }
  return null;
};

// Shares the driver's heading with the group: the compass when the device
// has one, otherwise the course between successive positions. Mount it only
// for the driver. When `needsPermission` is true, call `requestPermission`
// from a tap to turn the compass on (iOS).
export default function useDeviceOrientation() {
  const socket = useSocketStore((s) => s.socket);
  const userId = useUserStore((s) => s.user?.id);
  const location = useUserStore((s) => s.user?.location);
  const [canAsk, setCanAsk] = useState(false);
  const [compassSeen, setCompassSeen] = useState(false);
  // Bumped once permission is granted, to subscribe again
  const [granted, setGranted] = useState(0);
  const lastSent = useRef<{ heading: number; at: number } | null>(null);
  const lastCompassAt = useRef(0);
  const lastLocation = useRef<Coordinates | null | undefined>(undefined);

  const report = useCallback(
    (heading: number) => {
      if (!userId) return;
      const now = Date.now();
      const prev = lastSent.current;
      if (prev) {
        const elapsed = now - prev.at;
        const turn = Math.abs(normalize(heading - prev.heading + 180) - 180);
        if (elapsed < MIN_INTERVAL_MS) return;
        if (turn < MIN_TURN_DEGREES && elapsed < RESEND_MS) return;
      }
      lastSent.current = { heading, at: now };
      updateDriverHeading(userId, heading);
      // A heading queued while offline would be stale by the time it is sent
      socket?.volatile.emit(SocketEvents.UPDATE_HEADING, { heading });
    },
    [socket, userId],
  );

  useEffect(() => {
    const ctor = window.DeviceOrientationEvent as OrientationEventClass;
    setCanAsk(typeof ctor?.requestPermission === "function");

    const onOrientation = (event: Event) => {
      const heading = compassHeading(event as CompassEvent);
      if (heading === null) return;
      lastCompassAt.current = Date.now();
      setCompassSeen(true);
      report(heading);
    };
    // Chrome's plain deviceorientation is relative to where the device
    // started; its absolute twin is tied to north. iOS has only the plain one.
    const type =
      "ondeviceorientationabsolute" in window
        ? "deviceorientationabsolute"
        : "deviceorientation";
    window.addEventListener(type, onOrientation);
    return () => window.removeEventListener(type, onOrientation);
  }, [report, granted]);

  useEffect(() => {
    const prev = lastLocation.current;
    lastLocation.current = location;
    if (!prev || !location) return;
    if (Date.now() - lastCompassAt.current < COMPASS_STALE_MS) return;
    if (
      prev.latitude === location.latitude &&
      prev.longitude === location.longitude
    ) {
      return;
    }
    report(courseBetween(prev, location));
  }, [location, report]);

  const requestPermission = useCallback(async () => {
    const ctor = window.DeviceOrientationEvent as OrientationEventClass;
    try {
      if ((await ctor.requestPermission?.()) === "granted") {
        setGranted((n) => n + 1);
        return;
      }
    } catch (error) {
      console.error("Compass permission request failed:", error);
    }
    toast.error("Compass access was not allowed.");
  }, []);

  return { needsPermission: canAsk && !compassSeen, requestPermission };
}
