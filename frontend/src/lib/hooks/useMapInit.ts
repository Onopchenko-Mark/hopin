import mapboxgl from "mapbox-gl";
import { useCallback } from "react";
import { initialMapStyle, useMapStore, watchStyle } from "@/stores/MapStore";
import { isDark } from "@/lib/hooks/useIsDark";

// Custom hook to manage Mapbox map initialization
export const useMapInit = () => {
  const { map, setMap } = useMapStore();

  const attachToContainer = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;

      if (map) {
        const container = map.getContainer();
        if (el.contains(container)) return;
        el.replaceChildren(container);
        map.resize();
        return;
      }

      const mapInstance = new mapboxgl.Map({
        accessToken: process.env.NEXT_PUBLIC_MAPBOX_TOKEN!,
        container: el,
        style: initialMapStyle(isDark()),
        center: [-79.3832, 43.6532], // Toronto
        zoom: 12,
      });

      // The store follows the style's loading, as the map outlives the page
      // that is up when it lands
      watchStyle(mapInstance);
      mapInstance.on("error", (e) => console.error("Mapbox error:", e));

      setMap(mapInstance, mapboxgl.Marker);
    },
    [map, setMap],
  );

  return {
    attachToContainer,
    map,
  };
};
