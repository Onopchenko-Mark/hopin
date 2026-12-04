// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import toast from "react-hot-toast";
import { afterEach, expect, test, vi } from "vitest";
import AppToaster from "./AppToaster";

// jsdom has no matchMedia, which the toaster asks about reduced motion
vi.stubGlobal("matchMedia", () => ({ matches: false }));
afterEach(() => {
  toast.remove();
  cleanup();
});

// The fixed container that holds the toasts
const top = (text: string) => {
  let el = screen.getByText(text).parentElement;
  while (el && el.style.position !== "fixed") el = el.parentElement;
  return el!.style.top;
};

test("page toasts sit below the demo banner, a dialog's do not", () => {
  render(<AppToaster />);
  act(() => void toast("page"));
  expect(top("page")).toBe("calc(64px + var(--demo-banner-height, 0px))");
  cleanup();
  render(<AppToaster belowBanner={false} />);
  act(() => void toast("dialog"));
  expect(top("dialog")).toBe("64px");
});

// Every Dialog mounts a toaster of its own next to the page's. Closing the
// dialog must leave the page's toaster working: react-hot-toast 2.6 drops
// the first toaster's subscription instead of the closing one's.
test("the page's toaster still shows toasts after a dialog's closes", () => {
  render(<AppToaster />);
  const dialog = render(<AppToaster belowBanner={false} />);
  dialog.unmount();
  act(() => void toast("after the dialog"));
  expect(screen.getByText("after the dialog")).toBeTruthy();
});
