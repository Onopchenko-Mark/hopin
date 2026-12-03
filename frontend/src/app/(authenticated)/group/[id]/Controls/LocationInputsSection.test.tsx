// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type mapboxgl from "mapbox-gl";
import toast from "react-hot-toast";
import { fetchRoute } from "@/lib/apis/directionsAPI";
import { userApi } from "@/lib/apis/userAPI";
import { useGroupStore } from "@/stores/GroupStore";
import { useMapStore } from "@/stores/MapStore";
import { useUserStore } from "@/stores/UserStore";
import type { Place } from "@/types/location";
import type { Route } from "@/types/route";
import type { User } from "@/types/user";
import LocationInputsSection from "./LocationInputsSection";

// The pins on the map, as the Marker class places them
type Pin = { color?: string; at?: [number, number]; removed: boolean };
const pins: Pin[] = [];
class Marker {
  pin: Pin;
  constructor({ color }: { color?: string }) {
    this.pin = { color, removed: false };
    pins.push(this.pin);
  }
  setLngLat(at: [number, number]) {
    this.pin.at = at;
    return this;
  }
  addTo() {
    return this;
  }
  remove() {
    this.pin.removed = true;
  }
}
const easeTo = vi.fn();
// The ids of the map's layers and sources
const drawn = new Set<string>();
const add = ({ id }: { id: string }) => drawn.add(id);
const remove = (id: string) => drawn.delete(id);
const map = {
  easeTo,
  getLayer: (id: string) => drawn.has(id),
  getSource: (id: string) => drawn.has(id),
  addSource: (id: string) => drawn.add(id),
  addLayer: add,
  removeLayer: remove,
  removeSource: remove,
};

vi.mock("@/lib/apis/directionsAPI", () => ({ fetchRoute: vi.fn() }));
vi.mock("@/lib/apis/userAPI", () => ({
  userApi: { setDestination: vi.fn() },
}));
vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));
// Picking a place, as the input does from its suggestions, or editing the
// text in the field (which starts non-empty, so it can be cleared)
vi.mock("@/components/inputs/LocationInput", () => ({
  default: ({
    onSelect,
    onEdit,
  }: {
    onSelect: (place: Place) => void;
    onEdit: () => void;
  }) => (
    <>
      <input
        aria-label="Enter destination"
        defaultValue="L"
        onChange={onEdit}
      />
      {[library, park].map((place) => (
        <button key={place.id} onClick={() => onSelect(place)}>
          Pick {place.name}
        </button>
      ))}
    </>
  ),
}));

const ann: User = { id: "ann", name: "Ann", color: "#123456" };
const library: Place = {
  id: "place",
  name: "Library",
  color: "#000000",
  location: { latitude: 43.6, longitude: -79.4 },
};
const park: Place = {
  id: "park",
  name: "Park",
  color: "#000000",
  location: { latitude: 43.7, longitude: -79.5 },
};
const setGroup = (destination: Place | null, route: Route | null = null) =>
  act(() =>
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: ann,
        driver: null,
        members: [{ ...ann, destination }],
        route,
      },
    }),
  );

beforeEach(() => {
  pins.length = 0;
  drawn.clear();
  useUserStore.setState({ user: ann });
  useMapStore.setState({
    map: map as unknown as mapboxgl.Map,
    Marker: Marker as unknown as typeof mapboxgl.Marker,
    isLoaded: true,
  });
});
afterEach(cleanup);

test("the saved destination is pinned in the user's color and can be centered on", () => {
  setGroup(library);
  render(<LocationInputsSection />);
  expect(pins).toEqual([
    { color: "#123456", at: [-79.4, 43.6], removed: false },
  ]);

  fireEvent.click(screen.getByText(/Going to/));
  expect(easeTo).toHaveBeenCalledWith(
    expect.objectContaining({ center: [-79.4, 43.6] }),
  );

  setGroup(null);
  expect(pins[0].removed).toBe(true);
  expect(screen.queryByText(/Going to/)).toBeNull();
});

test("no second pin where the group's route drops the user off", () => {
  setGroup(library, {
    geometry: "",
    distance: 1,
    duration: 1,
    legs: [1],
    checkpoints: [{ ...library, id: "ann:dropoff", color: ann.color }],
  });
  render(<LocationInputsSection />);
  expect(pins).toEqual([]);
});

describe("the route preview to a picked place", () => {
  // A preview's pins: the picked place's, where they are still on the map
  const shown = () => pins.filter((pin) => !pin.removed).map((pin) => pin.at);
  const routeTo = (place: Place): Route => ({
    geometry: "",
    distance: 1,
    duration: 1,
    checkpoints: [place],
  });
  const show = () => render(<LocationInputsSection />);
  const pick = (place: Place) =>
    act(async () => {
      fireEvent.click(screen.getByText(`Pick ${place.name}`));
    });
  const answer = (place: Place) =>
    vi.mocked(fetchRoute).mockResolvedValueOnce(routeTo(place));
  const deferred = () => {
    let resolve!: (route: Route) => void;
    vi.mocked(fetchRoute).mockReturnValueOnce(
      new Promise((r) => (resolve = r)),
    );
    return resolve;
  };

  const edit = (value: string) =>
    fireEvent.change(screen.getByLabelText("Enter destination"), {
      target: { value },
    });
  const confirm = () =>
    screen.queryByRole("button", { name: "Confirm destination" });

  beforeEach(() => {
    vi.mocked(fetchRoute).mockReset();
    vi.mocked(toast.error).mockClear();
    vi.mocked(userApi.setDestination).mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    useUserStore.setState({
      user: { ...ann, location: { latitude: 43.65, longitude: -79.38 } },
    });
    setGroup(null);
  });

  test("a pick that cannot be previewed removes the previous preview", async () => {
    show();
    answer(library);
    await pick(library);
    expect(shown()).toEqual([[-79.4, 43.6]]);
    expect(drawn.has("user-route")).toBe(true);

    vi.mocked(fetchRoute).mockRejectedValueOnce(new Error("No route found"));
    await pick(park);
    expect(shown()).toEqual([]);
    expect(drawn.has("user-route")).toBe(false);
  });

  test("a pick still loading hides the previous preview", async () => {
    show();
    answer(library);
    await pick(library);
    deferred();
    await pick(park);
    expect(shown()).toEqual([]);
    expect(drawn.has("user-route")).toBe(false);
  });

  test("a pick without a location of the user removes the previous preview", async () => {
    show();
    answer(library);
    await pick(library);
    useUserStore.setState({ user: ann });
    await pick(park);
    expect(shown()).toEqual([]);
    expect(fetchRoute).toHaveBeenCalledTimes(1);
  });

  test("a new pick shows only its own preview", async () => {
    show();
    answer(library);
    await pick(library);
    answer(park);
    await pick(park);
    expect(shown()).toEqual([[-79.5, 43.7]]);
  });

  test("an earlier pick that loads late is not shown", async () => {
    show();
    const libraryLoaded = deferred();
    await pick(library);
    answer(park);
    await pick(park);
    await act(async () => libraryLoaded(routeTo(library)));
    expect(shown()).toEqual([[-79.5, 43.7]]);
  });

  test("leaving the page removes the preview", async () => {
    const { unmount } = show();
    answer(library);
    await pick(library);
    unmount();
    expect(shown()).toEqual([]);
    expect(drawn.has("user-route")).toBe(false);
  });

  test("a preview that loads after the page is gone is not drawn", async () => {
    const { unmount } = show();
    const loaded = deferred();
    await pick(library);
    unmount();
    await act(async () => loaded(routeTo(library)));
    expect(pins).toEqual([]);
    expect(drawn.size).toBe(0);
  });

  test("a pick shows Confirm and the preview", async () => {
    show();
    answer(library);
    await pick(library);
    expect(confirm()).not.toBeNull();
    expect(drawn.has("user-route")).toBe(true);
  });

  test.each(["Lib", ""])(
    "editing the field to %j after a pick drops it",
    async (value) => {
      show();
      answer(library);
      await pick(library);
      edit(value);
      expect(confirm()).toBeNull();
      expect(shown()).toEqual([]);
      expect(drawn.has("user-route")).toBe(false);
    },
  );

  test("an edit before the preview arrives keeps it off the map", async () => {
    show();
    const loaded = deferred();
    await pick(library);
    edit("Lib");
    await act(async () => loaded(routeTo(library)));
    expect(pins).toEqual([]);
    expect(drawn.has("user-route")).toBe(false);
  });

  test("a preview that fails after an edit raises no error", async () => {
    show();
    let reject!: (error: Error) => void;
    vi.mocked(fetchRoute).mockReturnValueOnce(
      new Promise((_, r) => (reject = r)),
    );
    await pick(library);
    edit("Lib");
    await act(async () => reject(new Error("offline")));
    expect(toast.error).not.toHaveBeenCalled();
  });

  test("Confirm saves the place picked after an edit", async () => {
    show();
    vi.mocked(userApi.setDestination).mockResolvedValue(ann);
    answer(library);
    await pick(library);
    edit("Pa");
    answer(park);
    await pick(park);
    fireEvent.click(confirm()!);
    await waitFor(() =>
      expect(userApi.setDestination).toHaveBeenCalledTimes(1),
    );
    expect(userApi.setDestination).toHaveBeenCalledWith(park);
  });
});
