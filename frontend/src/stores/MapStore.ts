import { create } from "zustand";
import { Coordinates } from "@/types/location";
import type mapboxgl from "mapbox-gl";
import { Route } from "@/types/route";
import { routeLine } from "@/utils/mapUtils";
import { MOBILE_QUERY } from "@/lib/hooks/useIsMobile";

type RouteTypes = "group" | "user";
type RouteParams = {
  id: string;
  color: string;
};
const RouteStyles: Record<RouteTypes, RouteParams> = {
  group: {
    id: "group-route",
    color: "#3887be",
  },
  user: {
    id: "user-route",
    color: "#f28cb1",
  },
};

// Store markers per route type, only on client
const routeMarkers: Partial<Record<RouteTypes, mapboxgl.Marker[]>> = {};

// Only the map component imports mapbox-gl, so the library loads with the
// pages that show a map. It hands over the Marker class along with the map.
interface MapDomainState {
  map: mapboxgl.Map | null;
  Marker: typeof mapboxgl.Marker | null;
  setMap: (map: mapboxgl.Map, Marker: typeof mapboxgl.Marker) => void;
  isLoaded: boolean;
  setIsLoaded: (isLoaded: boolean) => void;
}

export const useMapStore = create<MapDomainState>((set) => ({
  map: null,
  Marker: null,
  setMap: (map, Marker) => set({ map, Marker }),
  isLoaded: false,
  setIsLoaded: (isLoaded) => set({ isLoaded }),
}));

const MAP_STYLES = {
  light: "mapbox://styles/mapbox/streets-v12",
  dark: "mapbox://styles/mapbox/dark-v11",
};
// The style on the map ("" until the first one loads), and the one the
// theme asks for
let currentStyle = "";
let wantedStyle = "";
let switching = false;

// The base map to create the map with; watchStyle follows its loading
export const initialMapStyle = (dark: boolean) => {
  currentStyle = "";
  return (wantedStyle = MAP_STYLES[dark ? "dark" : "light"]);
};

// Swaps the base map for the theme. A new style drops the drawn routes:
// the group route is redrawn once it loads (see Map.tsx), and a previewed
// one is cleared with its markers.
export const setMapStyle = (dark: boolean) => {
  wantedStyle = dark ? MAP_STYLES.dark : MAP_STYLES.light;
  if (!switching) switchStyle();
};

const switchStyle = () => {
  const { map, setIsLoaded } = useMapStore.getState();
  if (!map || wantedStyle === currentStyle) return;
  clearRoute("user");
  setIsLoaded(false);
  watchStyle(map);
  map.setStyle(wantedStyle);
};

// Follows the map loading the wanted style, then sets isLoaded. The map
// outlives the pages that show it, so this, not a page, follows its first
// load too (useMapInit). Switches that overlap can finish out of order, so
// one runs at a time and a theme changed meanwhile follows it. If the style
// cannot be fetched, the old one stays and works as before.
export const watchStyle = (map: mapboxgl.Map) => {
  const style = wantedStyle;
  switching = true;
  const end = (loaded: boolean) => {
    map.off("style.load", onLoad);
    map.off("error", onError);
    switching = false;
    if (loaded) currentStyle = style;
    // A failed style is tried again only when the theme changes to it again
    else if (wantedStyle === style) wantedStyle = currentStyle;
    if (wantedStyle !== currentStyle) switchStyle();
    else if (currentStyle) useMapStore.getState().setIsLoaded(true);
  };
  const onLoad = () => end(true);
  // e.g. /styles/v1/mapbox/dark-v11: errors of the tiles are not a failure
  const stylePath = style.replace("mapbox://styles", "/styles/v1");
  const onError = ({
    error,
  }: {
    error?: { url?: string; message?: string };
  }) => {
    if (`${error?.url} ${error?.message}`.includes(stylePath)) end(false);
  };
  map.on("style.load", onLoad);
  map.on("error", onError);
};

export const clearRoute = (type: RouteTypes) => {
  const map = useMapStore.getState().map;
  const routeId = RouteStyles[type].id;
  if (map?.getLayer(routeId)) map.removeLayer(routeId);
  if (map?.getSource(routeId)) map.removeSource(routeId);
  // Remove markers if they exist
  if (routeMarkers[type] && routeMarkers[type]!.length > 0) {
    routeMarkers[type]!.forEach((marker) => marker.remove());
    routeMarkers[type] = [];
  }
};

export const drawRoute = (route: Route, type: RouteTypes) => {
  const { map, Marker, isLoaded } = useMapStore.getState();
  if (!map || !Marker || !isLoaded) return;

  const { id } = RouteStyles[type];
  // The preview's pink is faint on the light map, so it is deeper there. A
  // new style clears the preview (setMapStyle), so it never keeps the other
  // map's color.
  const color =
    type === "user" && currentStyle === MAP_STYLES.light
      ? "#d6336c"
      : RouteStyles[type].color;

  clearRoute(type);

  // Initialize markers array for this route type if it doesn't exist
  if (!routeMarkers[type]) {
    routeMarkers[type] = [];
  }

  // A route saved with a bad geometry is left off rather than half drawn
  try {
    // Redraw the route on the map
    map.addSource(id, {
      type: "geojson",
      data: routeLine(route),
    });

    map.addLayer({
      id,
      type: "line",
      source: id,
      layout: {
        "line-join": "round",
        "line-cap": "round",
      },
      paint: {
        "line-color": color,
        "line-width": 5,
        "line-opacity": 0.75,
      },
    });

    // Add a marker at each of the route's checkpoints with the color of that
    // checkpoint. The preview's only checkpoint is the picked place, which
    // takes the line's color.
    route.checkpoints.forEach((checkpoint) => {
      const marker = new Marker({
        color: type === "user" ? color : checkpoint.color,
      })
        .setLngLat([
          checkpoint.location.longitude,
          checkpoint.location.latitude,
        ])
        .addTo(map);
      routeMarkers[type]!.push(marker);
    });
  } catch (error) {
    clearRoute(type);
    console.warn("Could not draw the route:", error);
  }
};

// How many px of the map's bottom a phone's bottom sheet hides
const coveredBottom = (map: mapboxgl.Map) => {
  const sheet = document.querySelector("[data-covers-map]");
  if (!sheet) return 0;
  const box = map.getContainer().getBoundingClientRect();
  const top = sheet.getBoundingClientRect().top;
  return Math.min(Math.max(0, box.bottom - top), box.height);
};

// Centers the map on a place, in the part of it no sheet covers
export const centerOnLocation = (location: Coordinates) => {
  const { map } = useMapStore.getState();
  if (!map) return;

  map.easeTo({
    center: [location.longitude, location.latitude],
    duration: 1000,
    offset: [0, -coveredBottom(map) / 2],
  });
};

// Room at the top of a phone's map for a pin below the controls' cards
// (ControlsLayout), while leaving the route at least 160px of the map
const phoneTop = (container: HTMLElement) => {
  const controls = document.querySelector("[data-map-controls]");
  if (!controls) return 80;
  const PIN_HEIGHT = 41;
  const GAP = 12;
  const covered =
    controls.getBoundingClientRect().bottom -
    container.getBoundingClientRect().top;
  const top = Math.max(80, Math.ceil(covered) + PIN_HEIGHT + GAP);
  return Math.min(top, Math.max(80, container.clientHeight - 120 - 160));
};

// Shows the whole route, clear of the group page's controls: the panel on
// the left of a wide screen, or on a phone the cards at the top (measured)
// and the bottom sheet
export const fitRoute = (route: Route) => {
  const { map } = useMapStore.getState();
  if (!map) return;
  // A loop: spreading a long route into Math.min overflows the stack
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of routeLine(route).geometry.coordinates) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  // An empty route, or one off the earth, which mapbox-gl throws on
  const onEarth =
    -180 <= west &&
    west <= east &&
    east <= 180 &&
    -90 <= south &&
    south <= north &&
    north <= 90;
  if (!onEarth) return;
  const container = map.getContainer();
  const width = container.clientWidth;
  const padding = matchMedia(MOBILE_QUERY).matches
    ? { top: phoneTop(container), bottom: 120, left: 56, right: 56 }
    : {
        top: 48,
        bottom: 48,
        left: 112 + Math.max(320, 0.3 * width),
        right: 96,
      };
  try {
    map.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      { padding, duration: 0 },
    );
  } catch (error) {
    console.warn("Could not fit the map to the route:", error);
  }
};
