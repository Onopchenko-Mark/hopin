// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useIsMobile } from "./useIsMobile";

afterEach(() => vi.unstubAllGlobals());

// A media query list for a viewport this wide, as a browser evaluates the
// hook's query, with its change listener exposed
const viewport = (width: number) => {
  const media = {
    width,
    queries: [] as string[],
    listener: null as (() => void) | null,
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", (query: string) => {
    media.queries.push(query);
    const rem = Number(/^\(width < ([\d.]+)rem\)$/.exec(query)![1]);
    return {
      matches: media.width < rem * 16,
      addEventListener: (_: string, listener: () => void) =>
        (media.listener = listener),
      removeEventListener: media.removeEventListener,
    };
  });
  return media;
};

test("it is the exact complement of Tailwind's md breakpoint", () => {
  const media = viewport(767.5);
  expect(renderHook(() => useIsMobile()).result.current).toBe(true);
  expect(media.queries).toContain("(width < 48rem)");
  viewport(768);
  expect(renderHook(() => useIsMobile()).result.current).toBe(false);
});

test("it follows the viewport, and stops listening when unmounted", () => {
  const media = viewport(1024);
  const { result, unmount } = renderHook(() => useIsMobile());
  expect(result.current).toBe(false);
  media.width = 390;
  act(() => media.listener!());
  expect(result.current).toBe(true);
  unmount();
  expect(media.removeEventListener).toHaveBeenCalled();
});
