// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { useUserStore } from "@/stores/UserStore";
import AccountModal from "./AccountModal";

const leave = vi.hoisted(() => ({ may: true }));
vi.mock("@/lib/accountModal", () => ({
  useAccountTab: () => ({ tab: "profile", tripId: null }),
  mayLeave: () => leave.may,
  openAccount: vi.fn(),
  closeAccount: vi.fn(),
}));
vi.mock("./ProfileTab", () => ({ default: () => null }));

// jsdom has no showModal or scrollTo
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  Element.prototype.scrollTo = () => {};
});
afterEach(() => {
  cleanup();
  signOut.mockClear();
  leave.may = true;
});

const signOut = vi.fn();
const show = () => {
  useUserStore.setState({
    user: { id: "u", name: "Ann", color: "red", demoExpiresAt: null },
    signOut,
    signingOut: false,
  });
  return render(<AccountModal />);
};

// jsdom does no layout, so these guard the classes that let the menu
// scroll on short wide screens
test("the menu scrolls on its own and holds Sign out", () => {
  const { container } = show();
  const aside = container.ownerDocument.querySelector("aside")!;
  const classes = aside.className.split(" ");
  expect(classes).toContain("md:overflow-y-auto");
  expect(classes).toContain("md:min-h-0");
  const buttons = screen.getAllByRole("button", { name: "Sign out" });
  expect(buttons.every((b) => aside.contains(b))).toBe(true);
});

test("on phones Sign out sits outside the scrolling tab row", () => {
  show();
  const nav = screen.getByRole("navigation", { name: "Account" });
  const [phone, wide] = screen.getAllByRole("button", { name: "Sign out" });
  expect(phone.className.split(" ")).toContain("md:hidden");
  expect(nav.contains(phone)).toBe(false);
  expect(wide.className.split(" ")).toContain("hidden");
  expect(nav.contains(wide)).toBe(true);
});

test("each Sign out signs out, unless unsaved edits are kept", async () => {
  show();
  for (const button of screen.getAllByRole("button", { name: "Sign out" })) {
    fireEvent.click(button);
  }
  await vi.waitFor(() => expect(signOut).toHaveBeenCalledTimes(2));
  leave.may = false;
  fireEvent.click(screen.getAllByRole("button", { name: "Sign out" })[0]);
  await Promise.resolve();
  expect(signOut).toHaveBeenCalledTimes(2);
});

test("while signing out each Sign out says so and cannot be clicked", () => {
  show();
  act(() => useUserStore.setState({ signingOut: true }));
  const buttons = screen.getAllByRole("button", { name: "Signing out..." });
  expect(buttons).toHaveLength(2);
  expect(buttons.every((b) => b.hasAttribute("disabled"))).toBe(true);
});

test("the tab row fades at an edge with more tabs beyond it", () => {
  show();
  const nav = screen.getByRole("navigation", { name: "Account" });
  const size = (prop: string, value: number) =>
    Object.defineProperty(nav, prop, { configurable: true, value });
  size("clientWidth", 300);
  size("scrollWidth", 700);
  fireEvent.scroll(nav, { target: { scrollLeft: 0 } });
  expect(nav.dataset.moreEnd).toBe("true");
  expect(nav.dataset.moreStart).toBeUndefined();
  expect(nav.style.maskImage).toContain("transparent");
  fireEvent.scroll(nav, { target: { scrollLeft: 400 } });
  expect(nav.dataset.moreStart).toBe("true");
  expect(nav.dataset.moreEnd).toBeUndefined();
  size("scrollWidth", 300);
  fireEvent.scroll(nav, { target: { scrollLeft: 0 } });
  expect(nav.dataset.moreStart).toBeUndefined();
  expect(nav.dataset.moreEnd).toBeUndefined();
  expect(nav.style.maskImage).toBe("");
});

test("the tab is titled after the modal while it is open", () => {
  document.title = "Home | HopIn";
  show();
  expect(document.title).toBe("Account | HopIn");
  cleanup();
  expect(document.title).toBe("Home | HopIn");
});
