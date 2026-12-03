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
let currentStyle = "";

// The base map to create the map with
export const initialMapStyle = (dark: boolean) =>
  (currentStyle = dark ? MAP_STYLES.dark : MAP_STYLES.light);

// Swaps the base map for the theme. A new style drops the drawn routes:
// the group route is redrawn once it loads (see Map.tsx), and a previewed
// one is cleared with its markers.
export const setMapStyle = (dark: boolean) => {
  const { map, setIsLoaded } = useMapStore.getState();
  const style = dark ? MAP_STYLES.dark : MAP_STYLES.light;
  if (!map || style === currentStyle) return;
  currentStyle = style;
  clearRoute("user");
  setIsLoaded(false);
  map.once("style.load", () => setIsLoaded(true));
  map.setStyle(style);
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
      .setLngLat([checkpoint.location.longitude, checkpoint.location.latitude])
      .addTo(map);
    routeMarkers[type]!.push(marker);
  });
};

export const centerOnLocation = (location: Coordinates) => {
  const { map } = useMapStore.getState();
  if (!map) return;

  map.easeTo({
    center: [location.longitude, location.latitude],
    duration: 1000,
  });
};

// Shows the whole route, clear of the group page's controls: the panel on
// the left of a wide screen, or the bottom sheet of a phone
export const fitRoute = (route: Route) => {
  const { map } = useMapStore.getState();
  if (!map) return;
  const coords = routeLine(route).geometry.coordinates;
  const lngs = coords.map(([lng]) => lng);
  const lats = coords.map(([, lat]) => lat);
  const width = map.getContainer().clientWidth;
  const padding = matchMedia(MOBILE_QUERY).matches
    ? { top: 80, bottom: 120, left: 56, right: 56 }
    : {
        top: 48,
        bottom: 48,
        left: 112 + Math.max(320, 0.3 * width),
        right: 96,
      };
  map.fitBounds(
    [
      [Math.min(...lngs), Math.min(...lats)],
      [Math.max(...lngs), Math.max(...lats)],
    ],
    { padding, duration: 0 },
  );
};
