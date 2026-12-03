// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type mapboxgl from "mapbox-gl";
import { updateGroupMember, useGroupStore } from "@/stores/GroupStore";
import { useMapStore } from "@/stores/MapStore";
import { useUserStore } from "@/stores/UserStore";
import type { User } from "@/types/user";
import { useUserMarkers } from "./useUserMarkers";

// Markers on the map, by the name on their label
const onMap = new Map<string, unknown>();
vi.mock("mapbox-gl", () => ({
  default: {
    Marker: class {
      el: HTMLElement;
      constructor(el: HTMLElement) {
        this.el = el;
      }
      setLngLat() {
        return this;
      }
      addTo() {
        onMap.set(this.el.textContent!, this);
        return this;
      }
      remove() {
        onMap.delete(this.el.textContent!);
      }
      getElement() {
        return this.el;
      }
    },
  },
}));

const here = { latitude: 43.66, longitude: -79.39 };
const member = (name: string, location: User["location"]): User => ({
  id: name.toLowerCase(),
  name,
  color: "#123456",
  location,
});

test("a member whose position is forgotten leaves the map", () => {
  const [me, bob, cy] = [
    member("Me", here),
    member("Bob", here),
    member("Cy", null),
  ];
  act(() => {
    useMapStore.setState({
      map: {
        getBounds: () => ({ contains: () => true }),
        getBearing: () => 0,
        on: vi.fn(),
        off: vi.fn(),
      } as unknown as mapboxgl.Map,
    });
    useUserStore.setState({ user: me });
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: me,
        driver: null,
        members: [me, bob, cy],
        route: null,
      },
    });
  });
  renderHook(() => useUserMarkers());
  // Cy never shared a position
  expect([...onMap.keys()].sort()).toEqual(["Bob", "You"]);

  // What the server broadcasts when Bob signs out
  act(() => updateGroupMember({ ...bob, location: null }));
  expect([...onMap.keys()]).toEqual(["You"]);
});
