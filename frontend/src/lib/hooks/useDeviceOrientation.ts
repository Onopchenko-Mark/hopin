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
// For this long after a move, the course is used rather than the compass:
// the course is where the car goes, the compass only where the phone points
const COURSE_FRESH_MS = 10000;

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

// How far the screen is turned counterclockwise from the device's portrait
const screenAngle = () =>
  screen.orientation?.angle ??
  (window as { orientation?: number }).orientation ??
  0;

// The compass heading of the top of the screen in an orientation event, or
// null if it has none. The event's readings are of the device's portrait
// top edge, so the screen's turn is added.
export const compassHeading = (event: CompassEvent, angle = 0) => {
  const ios = event.webkitCompassHeading;
  if (typeof ios === "number" && ios >= 0) return normalize(ios + angle);
  // Elsewhere alpha grows counterclockwise, and is only tied to north when
  // the event is absolute
  if (event.absolute && typeof event.alpha === "number") {
    return normalize(360 - event.alpha + angle);
  }
  return null;
};

// Shares the driver's heading with the group: the course between successive
// positions while moving, otherwise the compass if the device has one. Mount
// it only for the driver. When `needsPermission` is true, call
// `requestPermission` from a tap to turn the compass on (iOS).
export default function useDeviceOrientation() {
  const socket = useSocketStore((s) => s.socket);
  const userId = useUserStore((s) => s.user?.id);
  const location = useUserStore((s) => s.user?.location);
  const [canAsk, setCanAsk] = useState(false);
  const [compassSeen, setCompassSeen] = useState(false);
  // Bumped once permission is granted, to subscribe again
  const [granted, setGranted] = useState(0);
  const lastSent = useRef<{ heading: number; at: number } | null>(null);
  const lastCourseAt = useRef(0);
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
      const heading = compassHeading(event as CompassEvent, screenAngle());
      if (heading === null) return;
      setCompassSeen(true);
      if (Date.now() - lastCourseAt.current < COURSE_FRESH_MS) return;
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
    if (
      prev.latitude === location.latitude &&
      prev.longitude === location.longitude
    ) {
      return;
    }
    lastCourseAt.current = Date.now();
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
