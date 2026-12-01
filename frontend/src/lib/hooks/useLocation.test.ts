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
  expect(result.current).toBeNull();

  act(() =>
    report({
      coords: { latitude: 43.66, longitude: -79.39 },
    } as GeolocationPosition),
  );
  expect(result.current).toEqual({ latitude: 43.66, longitude: -79.39 });
  expect(localStorage.getItem("location")).toBeNull();
  vi.unstubAllGlobals();
});

test("until enabled the browser is not asked, so it shows no prompt", () => {
  const watchPosition = vi.fn();
  vi.stubGlobal("navigator", { geolocation: { watchPosition } });
  const { result } = renderHook(() => useLocation(false));
  expect(result.current).toBeNull();
  expect(watchPosition).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
