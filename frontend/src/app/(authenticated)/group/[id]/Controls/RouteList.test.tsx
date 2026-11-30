// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createGroupRoute, useGroupStore } from "@/stores/GroupStore";
import type { User } from "@/types/user";
import RouteList from "./RouteList";

vi.mock("@/stores/GroupStore", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createGroupRoute: vi.fn(),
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

const dan = member("Dan", "Airport");
const ann = member("Ann", "Library");
const bob = member("Bob");

const setGroup = (members: User[]) =>
  act(() =>
    useGroupStore.setState({
      group: {
        id: "G",
        owner: dan,
        driver: dan,
        members,
        route: null,
        capacity: 12,
        canUpgrade: false,
      },
    }),
  );

// The list as the driver sees it, top to bottom
// The text of each row, found by its drag handle
const rows = () =>
  screen
    .getAllByRole("button")
    .filter((el) => el.getAttribute("aria-roledescription") === "sortable")
    .map((el) => el.parentElement!.textContent);

beforeEach(() => {
  useGroupStore.setState({ isRouteUpToDate: true });
  setGroup([dan, ann, bob]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

test("lists pickups, then drop-offs with the driver's own last", () => {
  render(<RouteList />);
  expect(rows()).toEqual([
    "Ann",
    "Bob",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
  ]);
  expect(screen.queryByText("Regenerate Route")).toBeNull();
});

test("a new member's stops are added and the route can be regenerated", async () => {
  render(<RouteList />);
  const cy = member("Cy", "Museum");
  setGroup([dan, ann, bob, cy]);
  expect(rows()).toEqual([
    "Ann",
    "Bob",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
    "Cy",
    "MuseumDrop off Cy",
  ]);

  await act(async () => fireEvent.click(screen.getByText("Regenerate Route")));
  // From the driver, through every stop in the listed order
  expect(createGroupRoute).toHaveBeenCalledWith([
    dan,
    ann,
    bob,
    { ...ann.destination, color: ann.color },
    { ...dan.destination, color: dan.color },
    cy,
    { ...cy.destination, color: cy.color },
  ]);
  expect(screen.queryByText("Regenerate Route")).toBeNull();
});

test("a member who leaves takes their stops along", () => {
  render(<RouteList />);
  setGroup([dan, bob]);
  expect(rows()).toEqual(["Bob", "AirportDrop off Dan"]);
  expect(screen.getByText("Regenerate Route")).toBeTruthy();
});

test("an outdated route can be regenerated without changes", () => {
  render(<RouteList />);
  act(() => useGroupStore.setState({ isRouteUpToDate: false }));
  expect(screen.getByText("Regenerate Route")).toBeTruthy();
});

test("the driver's order survives a member update", async () => {
  // dnd-kit measures rows to move between them; jsdom lays nothing out, so
  // stack each row 50px below the previous one
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const handle = this.closest("[aria-roledescription=sortable]");
      const row = handle?.parentElement ?? this;
      const i = row.parentElement
        ? [...row.parentElement.children].indexOf(row)
        : 0;
      return DOMRect.fromRect({ x: 0, y: i * 50, width: 300, height: 40 });
    },
  );
  render(<RouteList />);
  // Move Bob's pickup above Ann's with the keyboard
  const handle = screen.getByRole("button", {
    name: "Move the pickup of Bob",
  });
  await act(async () => {
    fireEvent.keyDown(handle, { code: "Space" });
  });
  await act(async () => {
    fireEvent.keyDown(document, { code: "ArrowUp" });
  });
  await act(async () => {
    fireEvent.keyDown(document, { code: "Space" });
  });
  expect(rows()).toEqual([
    "Bob",
    "Ann",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
  ]);
  expect(screen.getByText("Regenerate Route")).toBeTruthy();

  setGroup([dan, ann, { ...bob, location: { latitude: 1, longitude: 1 } }]);
  expect(rows()).toEqual([
    "Bob",
    "Ann",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
  ]);
});
