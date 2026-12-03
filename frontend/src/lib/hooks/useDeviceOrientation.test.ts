// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { updateDriverHeading } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import useDeviceOrientation, { compassHeading } from "./useDeviceOrientation";

vi.mock("@/stores/GroupStore", async (importOriginal) => ({
  ...(await importOriginal()),
  updateDriverHeading: vi.fn(),
}));

describe("the compass heading of the top of the screen", () => {
  const alpha = (alpha: number) =>
    ({ absolute: true, alpha }) as DeviceOrientationEvent;
  const ios = (webkitCompassHeading: number) =>
    ({ webkitCompassHeading }) as unknown as DeviceOrientationEvent;

  test.each([
    [0, 270],
    [90, 0],
    [180, 90],
    [270, 180],
    [-90, 180],
  ])("with the screen turned %i degrees", (angle, heading) => {
    // The device's top edge points west
    expect(compassHeading(alpha(90), angle)).toBe(heading);
    expect(compassHeading(ios(270), angle)).toBe(heading);
  });

  test("a reading not tied to north is none", () => {
    expect(
      compassHeading({ absolute: false, alpha: 90 } as DeviceOrientationEvent),
    ).toBeNull();
  });
});

describe("the heading shared while driving", () => {
  const start = { latitude: 43.65, longitude: -79.38 };
  const turn = (alpha: number) =>
    act(() => {
      window.dispatchEvent(
        Object.assign(new Event("deviceorientationabsolute"), {
          absolute: true,
          alpha,
        }),
      );
    });
  const moveTo = (location: typeof start) =>
    act(() => useUserStore.setState({ user: { ...user(), location } }));
  const user = () => useUserStore.getState().user!;
  const sent = vi.mocked(updateDriverHeading);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01"));
    sent.mockClear();
    Object.defineProperty(window, "ondeviceorientationabsolute", {
      value: null,
      configurable: true,
    });
    Object.defineProperty(screen, "orientation", {
      value: { angle: 90 },
      configurable: true,
    });
    useUserStore.setState({
      user: { id: "u1", name: "D", color: "#000", location: start },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (window as { ondeviceorientationabsolute?: unknown })
      .ondeviceorientationabsolute;
    delete (screen as { orientation?: unknown }).orientation;
  });

  test("follows the course while moving and the compass when stopped", () => {
    renderHook(() => useDeviceOrientation());
    // A phone in a landscape mount, its top edge pointing west
    turn(90);
    expect(sent).toHaveBeenLastCalledWith("u1", 0);

    vi.advanceTimersByTime(300);
    // About 40 m east
    moveTo({ ...start, longitude: start.longitude + 0.0005 });
    expect(sent).toHaveBeenLastCalledWith("u1", expect.closeTo(90, 0));
    vi.advanceTimersByTime(300);
    turn(180);
    expect(sent).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(10_000);
    turn(180);
    expect(sent).toHaveBeenLastCalledWith("u1", 270);
  });
});
