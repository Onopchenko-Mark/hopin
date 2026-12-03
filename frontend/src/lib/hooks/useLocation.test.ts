// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import useLocation from "./useLocation";

test("only a position the browser reports now counts, none is kept", () => {
  // Left behind by an earlier visit
  localStorage.setItem("location", '{"latitude":1,"longitude":2}');
  let report: PositionCallback = () => {};
  vi.stubGlobal("navigator", {
    geolocation: {
      watchPosition: (fn: PositionCallback) => ((report = fn), 1),
      clearWatch: vi.fn(),
    },
  });

  const { result } = renderHook(() => useLocation());
  expect(result.current.location).toBeNull();

  act(() =>
    report({
      coords: { latitude: 43.66, longitude: -79.39 },
    } as GeolocationPosition),
  );
  expect(result.current.location).toEqual({
    latitude: 43.66,
    longitude: -79.39,
  });
  expect(localStorage.getItem("location")).toBeNull();
  vi.unstubAllGlobals();
});

test("until enabled the browser is not asked, so it shows no prompt", () => {
  const watchPosition = vi.fn();
  vi.stubGlobal("navigator", { geolocation: { watchPosition } });
  const { result } = renderHook(() => useLocation(false));
  expect(result.current).toEqual({ location: null, error: null });
  expect(watchPosition).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test("says why there is no position, until one arrives", () => {
  let report: PositionCallback = () => {};
  let fail: PositionErrorCallback = () => {};
  vi.stubGlobal("navigator", {
    geolocation: {
      watchPosition: (ok: PositionCallback, err: PositionErrorCallback) => (
        (report = ok),
        (fail = err),
        1
      ),
      clearWatch: vi.fn(),
    },
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { result } = renderHook(() => useLocation());
  act(() => fail({ code: 1 } as GeolocationPositionError));
  expect(result.current.error).toBe("denied");
  act(() => fail({ code: 2 } as GeolocationPositionError));
  expect(result.current.error).toBe("unavailable");
  act(() =>
    report({ coords: { latitude: 1, longitude: 2 } } as GeolocationPosition),
  );
  expect(result.current).toEqual({
    location: { latitude: 1, longitude: 2 },
    error: null,
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a browser without geolocation says so", () => {
  vi.stubGlobal("navigator", {});
  const { result } = renderHook(() => useLocation());
  expect(result.current.error).toBe("unsupported");
  vi.unstubAllGlobals();
});
