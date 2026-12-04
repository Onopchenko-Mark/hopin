// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { animate } from "framer-motion";
import MobileSheet from "./MobileSheet";

vi.mock("framer-motion", async (original) => ({
  ...(await original<typeof import("framer-motion")>()),
  animate: vi.fn(),
}));

// jsdom has no layout, ResizeObserver or matchMedia
let height = 460;
let reduceMotion = false;
let resized = () => {};
const disconnect = vi.fn();
beforeEach(() => {
  height = 460;
  reduceMotion = false;
  vi.mocked(animate).mockReset();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion") && reduceMotion,
    addEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    () => height,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = () => render(<MobileSheet>x</MobileSheet>);
const sheet = () => screen.getByRole("button").parentElement!;
const nextFrame = () =>
  act(() => new Promise((done) => requestAnimationFrame(() => done(null))));

test("it is closed on its first paint, showing only the peek", () => {
  show();
  expect(sheet().style.transform).toContain("translateY(388px)");
});

test("one that starts open stays open until collapsed", async () => {
  reduceMotion = true;
  render(<MobileSheet startOpen>x</MobileSheet>);
  const handle = screen.getByRole("button", { name: "Collapse panel" });
  expect(handle.getAttribute("aria-expanded")).toBe("true");
  height = 560;
  act(resized);
  await nextFrame();
  expect(sheet().style.transform).not.toContain("translateY");
  fireEvent.click(handle);
  await nextFrame();
  expect(sheet().style.transform).toContain("translateY(488px)");
});

test("while closed it follows its content's height", async () => {
  show();
  height = 560;
  act(resized);
  await nextFrame();
  expect(sheet().style.transform).toContain("translateY(488px)");
});

test("it stops watching its height when it goes away", () => {
  show().unmount();
  expect(disconnect).toHaveBeenCalled();
});

test("with reduced motion the handle opens and closes it without a spring", async () => {
  reduceMotion = true;
  show();
  fireEvent.click(screen.getByRole("button", { name: "Expand panel" }));
  const handle = screen.getByRole("button", { name: "Collapse panel" });
  expect(handle.getAttribute("aria-expanded")).toBe("true");
  await nextFrame();
  expect(sheet().style.transform).not.toContain("translateY");
  fireEvent.click(handle);
  expect(handle.getAttribute("aria-label")).toBe("Expand panel");
  await nextFrame();
  expect(sheet().style.transform).toContain("translateY(388px)");
  expect(animate).not.toHaveBeenCalled();
});

test("otherwise the handle springs it, as the setting is when it moves", () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Expand panel" }));
  expect(animate).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, {
    type: "spring",
    stiffness: 300,
    damping: 30,
  });
  reduceMotion = true;
  fireEvent.click(screen.getByRole("button", { name: "Collapse panel" }));
  expect(animate).toHaveBeenCalledOnce();
  expect(sheet().style.transform).toContain("translateY(388px)");
});

const peek = () =>
  document.documentElement.style.getPropertyValue("--sheet-peek");

test("the map's logo and attribution clear the sheet only while it is up", () => {
  const { unmount } = show();
  expect(peek()).toBe("72px");
  unmount();
  expect(peek()).toBe("");
});
