// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createGroupRoute, useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { useIsMobile } from "@/lib/hooks/useIsMobile";
import type { Route } from "@/types/route";
import type { User } from "@/types/user";
import DriverControls, { RouteInfo } from "./DriverControls";

vi.mock("@/stores/GroupStore", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createGroupRoute: vi.fn(),
}));
vi.mock("@/lib/hooks/useIsMobile", () => ({ useIsMobile: vi.fn() }));
vi.mock("@/lib/hooks/useDeviceOrientation", () => ({
  default: () => ({ needsPermission: false, requestPermission: vi.fn() }),
}));
// The sheet's dragging is not part of these tests
vi.mock("@/components/MobileSheet", () => ({
  default: ({ children }: React.PropsWithChildren) => (
    <div data-testid="sheet">{children}</div>
  ),
}));

const member = (name: string, destination?: string): User => ({
  id: name.toLowerCase(),
  name,
  color: "#123456",
  location: { latitude: 43.7, longitude: -79.3 },
  destination: destination
    ? {
        id: `place-${destination}`,
        name: destination,
        color: "#000000",
        location: { latitude: 43.6, longitude: -79.4 },
      }
    : null,
});
const [dan, ann, bob] = [
  member("Dan", "Airport"),
  member("Ann"),
  member("Bob"),
];

beforeEach(() => {
  vi.mocked(useIsMobile).mockReturnValue(false);
  useUserStore.setState({ user: dan });
  useGroupStore.setState({
    group: {
      id: "G",
      joinCode: "JOIN-CODE",
      owner: dan,
      driver: dan,
      members: [dan, ann, bob],
      route: null,
    },
    isRouteUpToDate: true,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe.each([false, true])("on a phone: %s", (mobile) => {
  test("the driver can set, see and clear their destination", () => {
    vi.mocked(useIsMobile).mockReturnValue(mobile);
    render(<DriverControls />);
    const input = screen.getByPlaceholderText("Enter destination");
    // On phones it stays at the top, out of the closed sheet
    expect(!!screen.queryByTestId("sheet")?.contains(input)).toBe(false);
    expect(
      screen.getByRole("button", { name: "Going to Airport" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Clear destination" }),
    ).toBeTruthy();
  });
});

test("only the open tab shows, and the route keeps an unsaved order", async () => {
  // Rows stack 50px apart, for dnd-kit to move between them; the rest is
  // one tall box
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const row = this.querySelector(
        ":scope > [aria-roledescription=sortable]",
      );
      const i = row ? [...this.parentElement!.children].indexOf(this) : 0;
      return DOMRect.fromRect({
        x: 0,
        y: i * 50,
        width: 300,
        height: row ? 40 : 1000,
      });
    },
  );
  render(<DriverControls />);
  const handle = screen.getByRole("button", { name: "Move the pickup of Bob" });
  const stopDriving = screen.getByRole("button", {
    name: "Stop driving",
    hidden: true,
  });
  const shown = (el: Element) => !el.closest("[hidden]");
  expect([shown(handle), shown(stopDriving)]).toEqual([true, false]);

  // Bob's pickup moves above Ann's
  for (const [code, el] of [
    ["Space", handle],
    ["ArrowUp", document],
    ["Space", document],
  ] as const) {
    await act(async () => {
      fireEvent.keyDown(el, { code });
      // A picked-up stop listens for keys from the next task on
      await new Promise((resolve) => setTimeout(resolve));
    });
  }
  fireEvent.click(screen.getByRole("button", { name: "Members" }));
  expect([shown(handle), shown(stopDriving)]).toEqual([false, true]);

  fireEvent.click(screen.getByRole("button", { name: /^Route/ }));
  expect([shown(handle), shown(stopDriving)]).toEqual([true, false]);
  expect(screen.queryByText("Start trip")).toBeNull();
  await act(async () => fireEvent.click(screen.getByText("Update route")));
  const [stops] = vi.mocked(createGroupRoute).mock.calls[0];
  expect(stops.map((s) => s.id)).toEqual([
    "dan",
    "bob:pickup",
    "ann:pickup",
    "dan:dropoff",
  ]);
});

const setRoute = (route: Route | null) =>
  useGroupStore.setState({
    group: {
      id: "G",
      joinCode: "JOIN-CODE",
      owner: dan,
      driver: dan,
      members: [dan],
      route,
    },
  });

test("shows the route's distance as trips do, and its nearest minute", () => {
  setRoute({
    geometry: "",
    distance: 12_050,
    duration: 61,
    legs: [12_050],
    checkpoints: [],
  });
  render(<RouteInfo />);
  expect(screen.getByText("12.1 km")).toBeTruthy();
  expect(screen.getByText("1 min")).toBeTruthy();
});

test("shows nothing without a route", () => {
  setRoute(null);
  const { container } = render(<RouteInfo />);
  expect(container.firstChild).toBeNull();
});
