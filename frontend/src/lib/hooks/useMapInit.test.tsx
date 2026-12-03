// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useMapStore } from "@/stores/MapStore";
import { useMapInit } from "./useMapInit";

// The style.load listeners of the one map
const onLoad: (() => void)[] = [];
vi.mock("mapbox-gl", () => ({
  default: {
    Map: class {
      container: HTMLElement;
      constructor({ container }: { container: HTMLElement }) {
        this.container = document.createElement("div");
        container.replaceChildren(this.container);
      }
      on(type: string, fn: () => void) {
        if (type === "style.load") onLoad.push(fn);
      }
      off(type: string, fn: () => void) {
        if (type === "style.load" && onLoad.includes(fn)) {
          onLoad.splice(onLoad.indexOf(fn), 1);
        }
      }
      getContainer() {
        return this.container;
      }
      resize() {}
    },
    Marker: class {},
  },
}));

vi.stubGlobal("matchMedia", () => ({ matches: false }));

beforeEach(() => {
  onLoad.length = 0;
  useMapStore.setState({ map: null, isLoaded: false });
});

test("the map's first load counts though no page showed the map then", () => {
  const { result, unmount } = renderHook(() => useMapInit());
  act(() => result.current.attachToContainer(document.createElement("div")));
  unmount();
  [...onLoad].forEach((fn) => fn());
  expect(useMapStore.getState().isLoaded).toBe(true);
});

test("showing the map on another page listens for its load only once", () => {
  const { result, rerender } = renderHook(() => useMapInit());
  act(() => result.current.attachToContainer(document.createElement("div")));
  rerender();
  act(() => result.current.attachToContainer(document.createElement("div")));
  expect(onLoad).toHaveLength(1);
});
