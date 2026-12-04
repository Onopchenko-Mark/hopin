// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useUserStore } from "@/stores/UserStore";
import { formatDate } from "@/lib/dates";
import DemoBanner from "./DemoBanner";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const signOut = vi.fn();
const expiresAt = "2026-12-02T15:30:00.000Z";

test("a demo visitor sees when the demo is deleted and can end it to sign up", () => {
  useUserStore.setState({
    user: { id: "v", name: "Visitor", color: "red", demoExpiresAt: expiresAt },
    signOut,
    signingOut: false,
  });
  render(<DemoBanner />);
  const text = screen.getByRole("status").textContent;
  expect(text).toContain(
    `This is a demo account. On ${formatDate(expiresAt)} it and everything in it will be deleted.`,
  );
  // And what to try
  expect(text).toMatch(/drag a stop .* see the fare split\./);
  fireEvent.click(screen.getByRole("button", { name: /sign up/ }));
  expect(signOut).toHaveBeenCalledExactlyOnceWith("/signup");
});

test("ending the demo shows that it is under way and cannot be clicked again", () => {
  useUserStore.setState({
    user: { id: "v", name: "Visitor", color: "red", demoExpiresAt: expiresAt },
    signOut,
    signingOut: true,
  });
  render(<DemoBanner />);
  const button = screen.getByRole("button", { name: "Ending the demo..." });
  expect(button.hasAttribute("disabled")).toBe(true);
  expect(button.getAttribute("aria-busy")).toBe("true");
  signOut.mockClear();
  fireEvent.click(button);
  expect(signOut).not.toHaveBeenCalled();
});

test("a time that ends in a period shows no double period", () => {
  useUserStore.setState({
    user: { id: "v", name: "Visitor", color: "red", demoExpiresAt: expiresAt },
    signOut,
    signingOut: false,
  });
  render(<DemoBanner />);
  const text = screen.getByRole("status").textContent;
  expect(text).toMatch(/[ap]\.m\. it/);
  expect(text).not.toContain("..");
});

test("an account shows no banner", () => {
  useUserStore.setState({
    user: { id: "u", name: "Ann", color: "red", demoExpiresAt: null },
  });
  const { container } = render(<DemoBanner />);
  expect(container.innerHTML).toBe("");
  expect(bannerHeight()).toBe("");
});

const bannerHeight = () =>
  document.documentElement.style.getPropertyValue("--demo-banner-height");

test("the banner publishes its height for the toaster, until it goes away", () => {
  let height = 76;
  let resized = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const offsetHeight = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(() => height);
  useUserStore.setState({
    user: { id: "v", name: "Visitor", color: "red", demoExpiresAt: expiresAt },
  });
  const { unmount } = render(<DemoBanner />);
  expect(bannerHeight()).toBe("76px");
  height = 36;
  act(resized);
  expect(bannerHeight()).toBe("36px");
  unmount();
  expect(bannerHeight()).toBe("");
  offsetHeight.mockRestore();
  vi.unstubAllGlobals();
});
