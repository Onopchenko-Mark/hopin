// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import polyline from "@mapbox/polyline";
import type mapboxgl from "mapbox-gl";
import { MOBILE_QUERY } from "@/lib/hooks/useIsMobile";
import {
  centerOnLocation,
  drawRoute,
  fitRoute,
  initialMapStyle,
  setMapStyle,
  useMapStore,
  watchStyle,
} from "./MapStore";

const route = {
  // [lat, lng] points: the start far west, the end east
  geometry: polyline.encode(
    [
      [43.6555, -79.4598],
      [43.6648, -79.4183],
      [43.6503, -79.3596],
    ],
    6,
  ),
  distance: 1,
  duration: 1,
  checkpoints: [],
};

// An element over the map, as a page lays it out
const overlay = (attribute: string, rect: Partial<DOMRect>) => {
  const el = document.createElement("div");
  el.setAttribute(attribute, "");
  el.getBoundingClientRect = () => rect as DOMRect;
  document.body.append(el);
};
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

// jsdom has no matchMedia; a phone is narrower than 768px
const screenWidth = (width: number) =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === MOBILE_QUERY && width < 768,
  }));

describe("fitting the route", () => {
  // The padding the route is fitted with
  const fit = (width: number, height = 800, mapTop = 0) => {
    const fitBounds = vi.fn();
    const container = {
      clientWidth: width,
      clientHeight: height,
      getBoundingClientRect: () => ({ top: mapTop }),
    };
    const map = { getContainer: () => container, fitBounds };
    useMapStore.setState({ map: map as unknown as mapboxgl.Map });
    screenWidth(width);
    fitRoute(route);
    expect(fitBounds).toHaveBeenCalledExactlyOnceWith(
      [
        [-79.4598, 43.6503],
        [-79.3596, 43.6648],
      ],
      { padding: expect.anything(), duration: 0 },
    );
    return fitBounds.mock.calls[0][1].padding;
  };
  const controlsTo = (bottom: number) =>
    overlay("data-map-controls", { bottom });
  const desktop = { top: 48, bottom: 48, left: 496, right: 96 };
  const phone = (top: number) => ({ top, bottom: 120, left: 56, right: 56 });

  test("beside the panel on a wide screen", () => {
    expect(fit(1280)).toEqual(desktop);
    controlsTo(600);
    expect(fit(1280)).toEqual(desktop);
  });

  test("between a phone's sheet and the top of the map", () => {
    expect(fit(390)).toEqual(phone(80));
    controlsTo(27);
    expect(fit(390)).toEqual(phone(80));
  });

  test("with the pins below the cards at the top of a phone", () => {
    controlsTo(230);
    expect(fit(390)).toEqual(phone(283));
  });

  test("measured from the top of the map", () => {
    controlsTo(64 + 108);
    expect(fit(390, 800, 64)).toEqual(phone(161));
  });

  test("leaving the route some of a short map", () => {
    controlsTo(280);
    expect(fit(390, 500)).toEqual(phone(220));
  });
});

describe("centering on a place", () => {
  // How far up from the map's middle the place is put
  const lift = () => {
    const easeTo = vi.fn();
    const container = {
      getBoundingClientRect: () => ({ top: 56, bottom: 700, height: 644 }),
    };
    const map = { getContainer: () => container, easeTo };
    useMapStore.setState({ map: map as unknown as mapboxgl.Map });
    centerOnLocation({ latitude: 43.6, longitude: -79.4 });
    expect(easeTo).toHaveBeenCalledExactlyOnceWith({
      center: [-79.4, 43.6],
      duration: 1000,
      offset: [0, expect.any(Number)],
    });
    return -easeTo.mock.calls[0][0].offset[1];
  };
  const sheetAt = (top: number) => overlay("data-covers-map", { top });

  test.each([
    ["no sheet", null, 0],
    ["an open sheet", 315, 192.5],
    ["a closed sheet", 628, 36],
    ["a sheet over the whole map", 0, 322],
    ["a sheet below the map", 720, 0],
  ])("with %s", (_, top, expected) => {
    if (top !== null) sheetAt(top);
    expect(lift()).toBe(expected);
  });
});

describe("a route saved with a bad geometry", () => {
  const fitBounds = vi.fn();
  const withGeometry = (geometry: string) => ({ ...route, geometry });
  beforeEach(() => {
    fitBounds.mockClear();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    screenWidth(390);
    const map = { getContainer: () => ({ clientWidth: 390 }), fitBounds };
    useMapStore.setState({ map: map as unknown as mapboxgl.Map });
  });

  test("a route of a quarter million points is fitted", () => {
    const corners = [
      [0, 0],
      [0.2, 0.2],
    ];
    fitRoute(
      withGeometry(
        polyline.encode(corners as [number, number][], 6) +
          "??".repeat(250_000),
      ),
    );
    expect(fitBounds).toHaveBeenCalledOnce();
    expect(fitBounds.mock.calls[0][0]).toEqual(corners);
  });

  test("a route off the earth is not fitted", () => {
    // Latitude 300
    fitRoute(withGeometry("_ope{P??o}@"));
    fitRoute(withGeometry(""));
    expect(fitBounds).not.toHaveBeenCalled();
  });

  test("a route the map refuses is not left half drawn", () => {
    const layers = new Set<string>();
    const remove = (id: string) => layers.delete(id);
    const map = {
      getLayer: (id: string) => layers.has(id),
      getSource: (id: string) => layers.has(id),
      addSource: (id: string) => layers.add(id),
      addLayer: () => {
        throw new Error("Invalid LngLat");
      },
      removeLayer: remove,
      removeSource: remove,
    };
    useMapStore.setState({
      map: map as unknown as mapboxgl.Map,
      Marker: class {} as unknown as typeof mapboxgl.Marker,
      isLoaded: true,
    });
    expect(() => drawRoute(route, "group")).not.toThrow();
    expect(layers.size).toBe(0);
  });
});

describe("switching the base map", () => {
  const DARK = "mapbox://styles/mapbox/dark-v11";
  const LIGHT = "mapbox://styles/mapbox/streets-v12";
  // Listeners by event, as the map keeps them
  const listeners = new Map<string, Set<(e?: unknown) => void>>();
  const emit = (type: string, e?: unknown) =>
    [...(listeners.get(type) ?? [])].forEach((fn) => fn(e));
  const setStyle = vi.fn();
  const on = (type: string, fn: (e?: unknown) => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  };
  const map = {
    on,
    once: (type: string, fn: (e?: unknown) => void) => {
      const once = (e?: unknown) => {
        listeners.get(type)!.delete(once);
        fn(e);
      };
      on(type, once);
    },
    off: (type: string, fn: (e?: unknown) => void) =>
      listeners.get(type)?.delete(fn),
    setStyle,
    getLayer: () => undefined,
    getSource: () => undefined,
  } as unknown as mapboxgl.Map;
  const isLoaded = () => useMapStore.getState().isLoaded;

  // A map created light, as useMapInit creates it
  const create = () => {
    listeners.clear();
    setStyle.mockClear();
    initialMapStyle(false);
    useMapStore.setState({ map, Marker: null, isLoaded: false });
    watchStyle(map);
  };

  beforeEach(() => {
    create();
    emit("style.load");
  });

  test("a theme changed before the map first loaded is applied after it", () => {
    create();
    setMapStyle(true);
    expect(setStyle).not.toHaveBeenCalled();
    emit("style.load");
    expect(setStyle).toHaveBeenCalledExactlyOnceWith(DARK);
    expect(isLoaded()).toBe(false);
    emit("style.load");
    expect(isLoaded()).toBe(true);
  });

  test("a map whose first style failed is not ready, and tries again", () => {
    create();
    emit("error", {
      error: new Error("Failed to fetch /styles/v1/mapbox/streets-v12"),
    });
    expect(isLoaded()).toBe(false);
    setMapStyle(false);
    expect(setStyle).toHaveBeenCalledExactlyOnceWith(LIGHT);
    emit("style.load");
    expect(isLoaded()).toBe(true);
  });

  test("the map is ready again once the new style loads", () => {
    setMapStyle(true);
    expect(setStyle).toHaveBeenCalledExactlyOnceWith(DARK);
    expect(isLoaded()).toBe(false);
    emit("style.load");
    expect(isLoaded()).toBe(true);
  });

  test("the style already on the map is not loaded again", () => {
    setMapStyle(false);
    expect(setStyle).not.toHaveBeenCalled();
    expect(isLoaded()).toBe(true);
  });

  test("a theme changed during a switch is applied after it", () => {
    setMapStyle(true);
    setMapStyle(false);
    expect(setStyle).toHaveBeenCalledExactlyOnceWith(DARK);
    emit("style.load");
    expect(isLoaded()).toBe(false);
    expect(setStyle).toHaveBeenLastCalledWith(LIGHT);
    expect(listeners.get("style.load")!.size).toBe(1);
    emit("style.load");
    expect(isLoaded()).toBe(true);
    expect(setStyle).toHaveBeenCalledTimes(2);

    setMapStyle(true);
    expect(setStyle).toHaveBeenLastCalledWith(DARK);
  });

  test("a theme changed back during a switch ends on the first style", () => {
    setMapStyle(true);
    setMapStyle(false);
    setMapStyle(true);
    emit("style.load");
    expect(setStyle).toHaveBeenCalledExactlyOnceWith(DARK);
    expect(isLoaded()).toBe(true);
  });

  const styleError = (error: Error) => emit("error", { error });

  test("a style that cannot be fetched leaves the old one in use", () => {
    setMapStyle(true);
    styleError(
      new Error(
        "Failed to fetch https://api.mapbox.com/styles/v1/mapbox/dark-v11?access_token=x",
      ),
    );
    expect(isLoaded()).toBe(true);
    expect(listeners.get("style.load")!.size).toBe(0);
    expect(listeners.get("error")!.size).toBe(0);
    setMapStyle(false);
    expect(setStyle).toHaveBeenCalledTimes(1);
    setMapStyle(true);
    expect(setStyle).toHaveBeenCalledTimes(2);
  });

  test("an HTTP error for the style is a failure too", () => {
    setMapStyle(true);
    styleError(
      Object.assign(new Error("Not Found"), {
        status: 404,
        url: "https://api.mapbox.com/styles/v1/mapbox/dark-v11?access_token=x",
      }),
    );
    expect(isLoaded()).toBe(true);
  });

  test("a tile error during a switch is not a failure", () => {
    setMapStyle(true);
    emit("error", {
      sourceId: "composite",
      error: new Error("Failed to fetch https://api.mapbox.com/v4/x.pbf"),
    });
    expect(isLoaded()).toBe(false);
    emit("style.load");
    expect(isLoaded()).toBe(true);
  });

  test("an error after the new style loaded changes nothing", () => {
    setMapStyle(true);
    emit("style.load");
    styleError(new Error("Failed to fetch /styles/v1/mapbox/dark-v11"));
    expect(isLoaded()).toBe(true);
    setMapStyle(true);
    expect(setStyle).toHaveBeenCalledTimes(1);
  });
});
