// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type mapboxgl from "mapbox-gl";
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

const ann: User = { id: "ann", name: "Ann", color: "#123456" };
const library: Place = {
  id: "place",
  name: "Library",
  color: "#000000",
  location: { latitude: 43.6, longitude: -79.4 },
};
const setGroup = (destination: Place | null, route: Route | null = null) =>
  act(() =>
    useGroupStore.setState({
      group: {
        id: "G",
        owner: ann,
        driver: null,
        members: [{ ...ann, destination }],
        route,
      },
    }),
  );

beforeEach(() => {
  pins.length = 0;
  useUserStore.setState({ user: ann });
  useMapStore.setState({
    map: { easeTo } as unknown as mapboxgl.Map,
    Marker: Marker as unknown as typeof mapboxgl.Marker,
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
