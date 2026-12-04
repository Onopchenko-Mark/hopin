// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createGroupRoute,
  resyncGroup,
  useGroupStore,
} from "@/stores/GroupStore";
import { ApiError } from "@/utils/apiUtils";
import { tripApi } from "@/lib/apis/tripAPI";
import type { ActiveTrip } from "@/types/trip";
import type { User } from "@/types/user";
import type { Route } from "@/types/route";
import { hasLocation } from "@/lib/apis/directionsAPI";
import { useUserStore } from "@/stores/UserStore";
import RouteList from "./RouteList";

vi.mock("@/stores/GroupStore", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createGroupRoute: vi.fn(),
  resyncGroup: vi.fn(),
}));
vi.mock("@/lib/apis/tripAPI", () => ({
  tripApi: { progress: vi.fn(), start: vi.fn() },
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

const setGroup = (members: User[], route: Route | null = null) =>
  act(() =>
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: dan,
        driver: dan,
        members,
        route,
      },
    }),
  );

// A stored route through the given stops, as fetchRoute makes it
const routeThrough = (...stops: [string, User][]): Route => ({
  geometry: "",
  distance: 1,
  duration: 1,
  legs: stops.map(() => 1000),
  checkpoints: stops.map(([kind, user]) => ({
    id: `${user.id}:${kind}`,
    name: user.name,
    color: user.color,
    location: (kind === "dropoff" ? user.destination! : user).location!,
  })),
});

// The list as the driver sees it, top to bottom
// The text of each row, found by its drag handle
const rows = () =>
  screen
    .getAllByRole("button")
    .filter((el) => el.getAttribute("aria-roledescription") === "sortable")
    .map((el) => el.parentElement!.textContent);

// On the group page, whose <main> takes focus when nothing else can
const renderInPage = () =>
  render(
    <main tabIndex={-1}>
      <RouteList />
    </main>,
  );
const main = () => document.querySelector("main");

// Presses a button from the keyboard
const press = async (name: string) => {
  const button = screen.getByRole("button", { name });
  act(() => button.focus());
  await act(async () => fireEvent.click(button));
  return button;
};

beforeEach(() => {
  useGroupStore.setState({ isRouteUpToDate: true });
  setGroup([dan, ann, bob]);
  // Saves a route through the located stops, as the server's echo does
  vi.mocked(createGroupRoute).mockImplementation(async ([, ...stops]) => {
    const checkpoints = stops.filter(hasLocation);
    useGroupStore.setState((s) => ({
      group: {
        ...s.group!,
        route: {
          ...routeThrough(),
          legs: checkpoints.map(() => 1000),
          checkpoints,
        },
      },
      isRouteUpToDate: true,
    }));
    return true;
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

test("lists pickups, then drop-offs with the driver's own last", () => {
  setGroup(
    [dan, ann, bob],
    routeThrough(
      ["pickup", ann],
      ["pickup", bob],
      ["dropoff", ann],
      ["dropoff", dan],
    ),
  );
  render(<RouteList />);
  expect(rows()).toEqual([
    "AnnPick up",
    "BobPick up",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
  ]);
  expect(screen.queryByText("Update route")).toBeNull();
});

test("stop handles drag rather than scroll on a touch screen", () => {
  render(<RouteList />);
  const handles = screen
    .getAllByRole("button")
    .filter((el) => el.getAttribute("aria-roledescription") === "sortable");
  expect(handles).toHaveLength(4);
  for (const el of handles) expect(el.classList).toContain("touch-none");
});

test("a new member's stops are added and the route can be regenerated", async () => {
  render(<RouteList />);
  const cy = member("Cy", "Museum");
  setGroup([dan, ann, bob, cy]);
  expect(rows()).toEqual([
    "AnnPick up",
    "BobPick up",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
    "CyPick up",
    "MuseumDrop off Cy",
  ]);

  await act(async () => fireEvent.click(screen.getByText("Update route")));
  // From the driver, through every stop in the listed order, each named by
  // whose stop it is
  expect(createGroupRoute).toHaveBeenCalledWith([
    dan,
    { ...ann, id: "ann:pickup" },
    { ...bob, id: "bob:pickup" },
    { ...ann.destination, id: "ann:dropoff", color: ann.color },
    { ...dan.destination, id: "dan:dropoff", color: dan.color },
    { ...cy, id: "cy:pickup" },
    { ...cy.destination, id: "cy:dropoff", color: cy.color },
  ]);
  expect(screen.queryByText("Update route")).toBeNull();
});

test("a missing route can be made once two places have a location", async () => {
  render(<RouteList />);
  expect(screen.queryByText("Start trip")).toBeNull();
  await act(async () => fireEvent.click(screen.getByText("Update route")));
  expect(createGroupRoute).toHaveBeenCalledWith([
    dan,
    { ...ann, id: "ann:pickup" },
    { ...bob, id: "bob:pickup" },
    { ...ann.destination, id: "ann:dropoff", color: ann.color },
    { ...dan.destination, id: "dan:dropoff", color: dan.color },
  ]);
  expect(screen.getByText("Start trip")).toBeTruthy();
});

test("without two located places the panel says why there is no route", () => {
  const nowhere = { location: null, destination: null };
  const lost = { ...dan, ...nowhere };
  const set = (rider: User) =>
    act(() =>
      useGroupStore.setState({
        group: {
          id: "G",
          joinCode: "JOIN-CODE",
          owner: lost,
          driver: lost,
          members: [lost, rider],
          route: null,
        },
      }),
    );
  set({ ...bob, ...nowhere });
  render(<RouteList />);
  expect(rows()).toEqual(["BobNo location yet, not on the route"]);
  expect(screen.getByText(/once riders share where they are/)).toBeTruthy();
  expect(screen.queryByText("Update route")).toBeNull();
  expect(screen.queryByText("No stops yet")).toBeNull();

  // Bob shares where he is, and a destination: two places to route
  set({ ...bob, destination: ann.destination });
  expect(screen.getByText("Update route")).toBeTruthy();
  expect(screen.queryByText(/once riders share/)).toBeNull();
});

test("a member without a location is listed but marked as not on the route", () => {
  const away = { ...bob, location: null };
  const route = routeThrough(
    ["pickup", ann],
    ["dropoff", ann],
    ["dropoff", dan],
  );
  setGroup([dan, ann, away], route);
  render(<RouteList />);
  // Not a checkpoint, so last
  expect(rows()).toEqual([
    "AnnPick up",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
    "BobNo location yet, not on the route",
  ]);
  const row = (name: string) =>
    screen.getByRole("button", { name: `Move the pickup of ${name}` })
      .parentElement!;
  expect(row("Bob").className).toContain("border-dashed");
  expect(row("Bob").style.backgroundColor).toBe("");
  expect(row("Ann").className).not.toContain("border-dashed");
  expect(screen.getByText("Start trip")).toBeTruthy();
  expect(screen.queryByText("Update route")).toBeNull();

  setGroup([dan, ann, bob], route);
  expect(screen.queryByText(/not on the route/)).toBeNull();
  expect(row("Bob").className).not.toContain("border-dashed");
  expect(screen.getByText("Update route")).toBeTruthy();
});

test("a member who leaves takes their stops along", () => {
  render(<RouteList />);
  setGroup([dan, bob]);
  expect(rows()).toEqual(["BobPick up", "AirportDrop off Dan"]);
  expect(screen.getByText("Update route")).toBeTruthy();
});

test("an outdated route can be regenerated without changes", () => {
  render(<RouteList />);
  act(() => useGroupStore.setState({ isRouteUpToDate: false }));
  expect(screen.getByText("Update route")).toBeTruthy();
});

// dnd-kit measures rows to move between them; jsdom lays nothing out, so
// stack each row 50px below the previous one
const layOutRows = () =>
  vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      const handle = this.closest("[aria-roledescription=sortable]");
      const row = handle?.parentElement ?? this;
      const i = row.parentElement
        ? [...row.parentElement.children].indexOf(row)
        : 0;
      return DOMRect.fromRect({ x: 0, y: i * 50, width: 300, height: 40 });
    });
// Keys go to the focused element, as for a keyboard user. A drag handle
// without focus would get it back from dnd-kit a frame after the drop,
// taking it from wherever a test has put it by then.
const pressKey = (code: string, el?: HTMLElement) =>
  act(async () => {
    el?.focus();
    fireEvent.keyDown(el ?? document, { code });
    // A picked-up stop listens for keys from the next task on
    await new Promise((resolve) => setTimeout(resolve));
  });
// Moves a pickup one row up with the keyboard
const moveUp = async (name: string) => {
  await pressKey(
    "Space",
    screen.getByRole("button", { name: `Move the pickup of ${name}` }),
  );
  await pressKey("ArrowUp");
  await pressKey("Space");
  // If the drop left focus elsewhere, dnd-kit hands it back to the handle on
  // the next animation frame. Wait for that frame so it cannot move focus in
  // the middle of a later check.
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
};
const moveBobUp = () => moveUp("Bob");

test("the driver's order survives a member update", async () => {
  layOutRows();
  render(<RouteList />);
  await moveBobUp();
  expect(rows()).toEqual([
    "BobPick up",
    "AnnPick up",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
  ]);
  expect(screen.getByText("Update route")).toBeTruthy();

  setGroup([dan, ann, { ...bob, location: { latitude: 1, longitude: 1 } }]);
  expect(rows()).toEqual([
    "BobPick up",
    "AnnPick up",
    "LibraryDrop off Ann",
    "AirportDrop off Dan",
  ]);
});

test("a screen reader hears stops by name while one is dragged", async () => {
  layOutRows();
  render(<RouteList />);
  const live = () =>
    document.querySelector('[id^="DndLiveRegion"]')!.textContent;
  const heard: string[] = [];
  const handle = screen.getByRole("button", { name: "Move the pickup of Bob" });
  await pressKey("Space", handle);
  heard.push(live()!);
  expect(live()).toBe("Picked up the pickup of Bob, stop 2 of 4.");
  await pressKey("ArrowUp");
  heard.push(live()!);
  expect(live()).toBe(
    "The pickup of Bob is now stop 1 of 4, before the pickup of Ann.",
  );
  await pressKey("Space");
  heard.push(live()!);
  expect(live()).toBe("Dropped the pickup of Bob at stop 1 of 4.");

  await pressKey("Space", handle);
  await pressKey("ArrowDown");
  await pressKey("Escape");
  heard.push(live()!);
  expect(live()).toBe("Cancelled. The pickup of Bob stays at stop 1 of 4.");
  expect(heard.join(" ")).not.toMatch(/:pickup|:dropoff/);
});

describe("a reorder saved", () => {
  const stored = () =>
    routeThrough(
      ["pickup", ann],
      ["pickup", bob],
      ["dropoff", ann],
      ["dropoff", dan],
    );
  const update = () =>
    act(async () => fireEvent.click(screen.getByText(/Update/)));
  beforeEach(async () => {
    setGroup([dan, ann, bob], stored());
    layOutRows();
    render(<RouteList />);
    await moveBobUp();
  });

  test("a failed update keeps the reorder and does not offer Start trip", async () => {
    vi.mocked(createGroupRoute).mockResolvedValue(false);
    await update();
    expect(screen.getByText("Update route")).toBeTruthy();
    expect(screen.queryByText("Start trip")).toBeNull();
    expect(rows()).toEqual([
      "BobPick up",
      "AnnPick up",
      "LibraryDrop off Ann",
      "AirportDrop off Dan",
    ]);
    await update();
    expect(createGroupRoute).toHaveBeenCalledTimes(2);
    expect(vi.mocked(createGroupRoute).mock.calls[1][0][1].id).toBe(
      "bob:pickup",
    );
  });

  test("update is disabled while saving", async () => {
    let resolve: (saved: boolean) => void = () => {};
    vi.mocked(createGroupRoute).mockReturnValue(
      new Promise((r) => (resolve = r)),
    );
    await update();
    const button = screen.getByRole("button", { name: "Updating route..." });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("Start trip")).toBeNull();
    await act(async () => fireEvent.click(button));
    expect(createGroupRoute).toHaveBeenCalledTimes(1);
    await act(async () => resolve(true));
    expect(screen.getByText("Start trip")).toBeTruthy();
  });

  // A browser moves focus off the disabled button: Chrome to <body>, others
  // possibly to the group around it
  test.each([
    ["body", (button: HTMLElement) => button.blur()],
    ["group", (button: HTMLElement) => button.parentElement!.focus()],
  ])(
    "focus moves on to Start trip once the disabled update is saved (focus on the %s)",
    async (_, moveOff) => {
      let resolve: (saved: boolean) => void = () => {};
      vi.mocked(createGroupRoute).mockReturnValue(
        new Promise((r) => (resolve = r)),
      );
      const button = screen.getByRole("button", { name: "Update route" });
      act(() => button.focus());
      await update();
      expect(document.activeElement).toBe(button);
      act(() => moveOff(button));
      await act(async () => resolve(true));
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Start trip" }),
      );
    },
  );

  test("a reorder made while saving still needs its own update", async () => {
    let resolve: (saved: boolean) => void = () => {};
    vi.mocked(createGroupRoute).mockReturnValue(
      new Promise((r) => (resolve = r)),
    );
    await update();
    await moveUp("Ann");
    await act(async () => resolve(true));
    expect(screen.getByText("Update route")).toBeTruthy();
  });
});

test("a stored route that matches the stops can start a trip", () => {
  setGroup(
    [dan, ann, bob],
    // In another order than the list
    routeThrough(
      ["pickup", bob],
      ["pickup", ann],
      ["dropoff", ann],
      ["dropoff", dan],
    ),
  );
  render(<RouteList />);
  expect(screen.queryByText("Update route")).toBeNull();
  expect(screen.getByText("Start trip")).toBeTruthy();
});

test("a stored route that misses a stop, or has an old one, is regenerated", () => {
  // Saved before Ann had a destination
  setGroup(
    [dan, ann, bob],
    routeThrough(["pickup", ann], ["pickup", bob], ["dropoff", dan]),
  );
  render(<RouteList />);
  expect(screen.getByText("Update route")).toBeTruthy();
  expect(screen.queryByText("Start trip")).toBeNull();
  cleanup();

  // Ann's destination moved since
  const moved = {
    ...ann,
    destination: {
      ...ann.destination!,
      location: { latitude: 1, longitude: 1 },
    },
  };
  setGroup(
    [dan, moved, bob],
    routeThrough(
      ["pickup", ann],
      ["pickup", bob],
      ["dropoff", ann],
      ["dropoff", dan],
    ),
  );
  render(<RouteList />);
  expect(screen.getByText("Update route")).toBeTruthy();
});

test("a route made before the driver had a location is regenerated once they have one", () => {
  // Without the driver's location the route starts at the first stop
  const fromFirstStop = {
    ...routeThrough(
      ["pickup", ann],
      ["pickup", bob],
      ["dropoff", ann],
      ["dropoff", dan],
    ),
    legs: [1000, 1000, 1000],
  };
  const lost = { ...dan, location: undefined };
  const setRoute = (route: Route) =>
    act(() =>
      useGroupStore.setState({
        group: {
          id: "G",
          joinCode: "JOIN-CODE",
          owner: lost,
          driver: lost,
          members: [lost, ann, bob],
          route,
        },
      }),
    );
  setRoute(fromFirstStop);
  render(<RouteList />);
  expect(screen.getByText("Start trip")).toBeTruthy();

  // One saved before legs were kept cannot start a trip either way
  setRoute({ ...fromFirstStop, legs: undefined });
  expect(screen.getByText("Update route")).toBeTruthy();

  setGroup([dan, ann, bob], fromFirstStop);
  expect(screen.getByText("Update route")).toBeTruthy();
});

test("focus moves on to the next action when the focused one goes away", () => {
  render(<RouteList />);
  act(() => useGroupStore.setState({ isRouteUpToDate: false }));
  act(() => screen.getByRole("button", { name: "Update route" }).focus());
  // The new route arrives
  act(() =>
    useGroupStore.setState((s) => ({
      group: {
        ...s.group!,
        route: routeThrough(
          ["pickup", ann],
          ["pickup", bob],
          ["dropoff", ann],
          ["dropoff", dan],
        ),
      },
      isRouteUpToDate: true,
    })),
  );
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Start trip" }),
  );
});

test("starting a trip moves focus to the page", async () => {
  setGroup(
    [dan, ann, bob],
    routeThrough(
      ["pickup", ann],
      ["pickup", bob],
      ["dropoff", ann],
      ["dropoff", dan],
    ),
  );
  vi.mocked(tripApi.start).mockResolvedValue({
    id: "T",
    startedAt: "",
    resumeFrom: null,
    doneStops: 0,
    revision: 0,
    stops: [],
    participants: [],
  });
  renderInPage();
  await press("Start trip");
  expect(screen.queryByText("Start trip")).toBeNull();
  expect(document.activeElement).toBe(main());
});

describe("during a trip", () => {
  // Ann's pickup is done, then Dan's drop-off is next
  const trip = (doneStops: number): ActiveTrip => ({
    id: "T",
    startedAt: "",
    resumeFrom: null,
    doneStops,
    revision: 0,
    stops: [
      { id: "ann:pickup", participantId: "pa", kind: "pickup", name: null },
      {
        id: "dan:dropoff",
        participantId: "pd",
        kind: "dropoff",
        name: "Airport",
      },
      { id: "gone:dropoff", participantId: "pg", kind: "dropoff", name: "Zoo" },
    ],
    participants: [
      { id: "pd", name: "Dan", isDriver: true },
      { id: "pa", name: "Ann", isDriver: false },
      { id: "pg", name: "Gus", isDriver: false },
    ].map((p) => ({
      ...p,
      removed: false,
      userId: p.name.toLowerCase(),
      avatar: null,
      color: "#123456",
      share: null,
    })),
  });
  const startTrip = (doneStops: number | ActiveTrip) =>
    act(() =>
      useGroupStore.setState((s) => ({
        group: {
          ...s.group!,
          activeTrip:
            typeof doneStops === "number" ? trip(doneStops) : doneStops,
        },
      })),
    );
  const barOf = (text: string) =>
    screen.getByText(text).parentElement!.style.borderLeftColor;
  const route = routeThrough(
    ["pickup", ann],
    ["dropoff", dan],
    ["dropoff", ann],
  );

  test("stops done are locked and the rest can be regenerated", async () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    startTrip(1);
    expect(barOf("Picked up Ann")).toBe("rgb(18, 52, 86)");
    // In the route's order
    expect(rows()).toEqual([
      "AirportDrop off DanDropped off",
      "LibraryDrop off Ann",
    ]);
    // Stops checked off since the route was made do not outdate it
    expect(screen.queryByText("Update route")).toBeNull();
    expect(screen.queryByText("Start trip")).toBeNull();

    act(() => useGroupStore.setState({ isRouteUpToDate: false }));
    await act(async () => fireEvent.click(screen.getByText("Update route")));
    expect(createGroupRoute).toHaveBeenCalledWith([
      dan,
      { ...dan.destination, id: "dan:dropoff", color: dan.color },
      { ...ann.destination, id: "ann:dropoff", color: ann.color },
    ]);
  });

  test("a failed reroute can be tried again", async () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    startTrip(1);
    act(() => useGroupStore.setState({ isRouteUpToDate: false }));
    vi.mocked(createGroupRoute).mockResolvedValue(false);
    await act(async () => fireEvent.click(screen.getByText("Update route")));
    expect(screen.getByText("Update route")).toBeTruthy();
  });

  test("a member without a location gets no check-off", () => {
    setGroup([dan, ann, { ...bob, location: null }], route);
    render(<RouteList />);
    startTrip(1);
    expect(screen.getByText("No location yet, not on the route")).toBeTruthy();
    expect(screen.getAllByText("Dropped off")).toHaveLength(1);
  });

  test("the driver checks off the next stop and undoes the last", async () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    startTrip(1);
    vi.mocked(tripApi.progress).mockResolvedValue(trip(2));
    await act(async () => fireEvent.click(screen.getByText("Dropped off")));
    expect(tripApi.progress).toHaveBeenLastCalledWith("G", {
      from: 1,
      doneStops: 2,
      stopId: "dan:dropoff",
    });
    expect(screen.getByText("Dropped off Dan at Airport")).toBeTruthy();

    // Gus left the group, but his stop is still the trip's next
    expect(screen.getByText("Drop off Gus at Zoo")).toBeTruthy();
    expect(screen.getAllByText("Undo")).toHaveLength(1);
    vi.mocked(tripApi.progress).mockResolvedValue(trip(1));
    await act(async () => fireEvent.click(screen.getByText("Undo")));
    expect(tripApi.progress).toHaveBeenLastCalledWith("G", {
      from: 2,
      doneStops: 1,
      stopId: "dan:dropoff",
    });
    expect(screen.getByText("Dropped off")).toBeTruthy();
  });

  test("a rider aboard since the start is not picked up", async () => {
    const cat = member("Cat", "Zoo");
    setGroup([dan, cat], routeThrough(["dropoff", cat], ["dropoff", dan]));
    render(<RouteList />);
    const { stops, participants } = trip(0);
    act(() =>
      useGroupStore.setState((s) => ({
        group: {
          ...s.group!,
          activeTrip: {
            ...trip(0),
            stops: [
              {
                id: "cat:dropoff",
                participantId: "pc",
                kind: "dropoff",
                name: "Zoo",
              },
              stops[1],
            ],
            participants: [
              participants[0],
              { ...participants[1], id: "pc", userId: "cat", name: "Cat" },
            ],
          },
        },
      })),
    );
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText("Update route")).toBeNull();

    act(() => useGroupStore.setState({ isRouteUpToDate: false }));
    await act(async () => fireEvent.click(screen.getByText("Update route")));
    expect(createGroupRoute).toHaveBeenCalledWith([
      dan,
      { ...cat.destination, id: "cat:dropoff", color: cat.color },
      { ...dan.destination, id: "dan:dropoff", color: dan.color },
    ]);
  });

  test("a pickup stays where the route has it once the rider's location is gone", async () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    startTrip(0);
    act(() =>
      useGroupStore.setState((s) => ({
        group: { ...s.group!, members: [dan, { ...ann, location: null }] },
      })),
    );
    expect(screen.queryByText("Update route")).toBeNull();

    act(() => useGroupStore.setState({ isRouteUpToDate: false }));
    await act(async () => fireEvent.click(screen.getByText("Update route")));
    expect(createGroupRoute).toHaveBeenCalledWith([
      dan,
      { ...ann, id: "ann:pickup" },
      { ...dan.destination, id: "dan:dropoff", color: dan.color },
      { ...ann.destination, id: "ann:dropoff", color: ann.color },
    ]);
  });

  test("a stop with no member color gets a neutral bar", () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    const deleted = trip(1);
    deleted.participants[1] = {
      ...deleted.participants[1],
      color: null,
      userId: null,
      name: "Deleted user",
    };
    // The next stop is nobody's
    deleted.stops[1] = {
      id: "x",
      participantId: null,
      kind: null,
      name: "Zoo",
    };
    startTrip(deleted);
    expect(barOf("Picked up Deleted user")).toBe("var(--color-gray-300)");
    expect(barOf("Zoo")).toBe("var(--color-gray-300)");
  });

  test("a check-off answered after a newer change of route leaves the new route", async () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    startTrip(1);
    let answer!: (trip: ActiveTrip) => void;
    vi.mocked(tripApi.progress).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    fireEvent.click(screen.getByText("Dropped off"));
    // The check-off, then the route without Gus, reach the group first
    const rerouted = {
      ...trip(2),
      revision: 2,
      stops: trip(2).stops.slice(0, 2),
    };
    act(() =>
      useGroupStore.setState((s) => ({
        group: { ...s.group!, activeTrip: rerouted },
      })),
    );
    await act(async () => answer({ ...trip(2), revision: 1 }));
    expect(useGroupStore.getState().group?.activeTrip).toEqual(rerouted);
    expect(screen.queryByText("Drop off Gus at Zoo")).toBeNull();
  });

  test("a trip that changed meanwhile is read again", async () => {
    setGroup([dan, ann], route);
    render(<RouteList />);
    startTrip(1);
    vi.mocked(tripApi.progress).mockRejectedValue(
      new ApiError("The trip changed meanwhile.", 409),
    );
    await act(async () => fireEvent.click(screen.getByText("Dropped off")));
    expect(resyncGroup).toHaveBeenCalledOnce();
  });

  test("checking a stop off moves focus to the next one's button", async () => {
    setGroup([dan, ann], route);
    renderInPage();
    startTrip(1);
    vi.mocked(tripApi.progress).mockResolvedValue(trip(2));
    const pressed = await press("Dropped off");
    // On Gus's row now
    const next = screen.getByRole("button", { name: "Dropped off" });
    expect(next).not.toBe(pressed);
    expect(document.activeElement).toBe(next);

    // The last stop leaves Undo
    vi.mocked(tripApi.progress).mockResolvedValue(trip(3));
    await press("Dropped off");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Undo" }),
    );
  });

  test("Undo moves focus to the Undo on the row before", async () => {
    setGroup([dan, ann], route);
    renderInPage();
    startTrip(2);
    vi.mocked(tripApi.progress).mockResolvedValue(trip(1));
    const pressed = await press("Undo");
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).not.toBe(pressed);
    expect(document.activeElement).toBe(undo);
  });

  test("Undo of the only stop done moves focus to the check-off", async () => {
    setGroup([dan, ann], route);
    renderInPage();
    startTrip(1);
    vi.mocked(tripApi.progress).mockResolvedValue(trip(0));
    await press("Undo");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Picked up" }),
    );
  });

  test("a check-off that fails puts focus back on its button", async () => {
    setGroup([dan, ann], route);
    renderInPage();
    startTrip(1);
    let fail = () => {};
    vi.mocked(tripApi.progress).mockReturnValue(
      new Promise((_, reject) => (fail = () => reject(new Error("Offline")))),
    );
    const pressed = await press("Dropped off");
    // Saving disables it, which browsers blur
    act(() => pressed.blur());
    await act(async () => fail());
    expect(document.activeElement).toBe(pressed);
  });

  test("focus is left alone when it moved on or was elsewhere", async () => {
    setGroup([dan, ann], route);
    renderInPage();
    startTrip(1);
    let save = () => {};
    vi.mocked(tripApi.progress).mockReturnValue(
      new Promise((resolve) => (save = () => resolve(trip(2)))),
    );
    // Moved on to the page while the stop was saved
    await press("Dropped off");
    act(() => main()!.focus());
    await act(async () => save());
    expect(document.activeElement).toBe(main());

    // A click that did not focus the button, as in Safari
    vi.mocked(tripApi.progress).mockResolvedValue(trip(3));
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Dropped off" })),
    );
    expect(document.activeElement).toBe(main());
  });

  test("updating the route moves focus to the page", () => {
    setGroup([dan, ann], route);
    renderInPage();
    startTrip(1);
    act(() => useGroupStore.setState({ isRouteUpToDate: false }));
    act(() => screen.getByRole("button", { name: "Update route" }).focus());
    // The new route arrives
    act(() => useGroupStore.setState({ isRouteUpToDate: true }));
    expect(screen.queryByText("Update route")).toBeNull();
    expect(document.activeElement).toBe(main());
  });
});

test("a driver alone with nowhere to go sees how stops arrive", () => {
  setGroup([{ ...dan, destination: null }]);
  render(<RouteList />);
  expect(
    screen.getByRole("heading", { level: 2, name: "No stops yet" }),
  ).toBeTruthy();
  expect(screen.getByText("JOIN-CODE")).toBeTruthy();
  expect(screen.queryByText("Update route")).toBeNull();
  // The list comes back once a rider joins
  setGroup([{ ...dan, destination: null }, ann]);
  expect(rows()).toEqual(["AnnPick up", "LibraryDrop off Ann"]);
});

test("the owner removes members from the member list, not the route", () => {
  useUserStore.setState({ user: dan });
  render(<RouteList />);
  expect(rows().length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
  useUserStore.setState({ user: null });
});
