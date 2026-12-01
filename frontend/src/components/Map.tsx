"use client";
import { useEffect, useRef } from "react";
import "mapbox-gl/dist/mapbox-gl.css";
import "./Map.css";
import { useMapInit } from "@/lib/hooks/useMapInit";
import { useUserMarkers } from "@/lib/hooks/useUserMarkers";
import {
  clearRoute,
  drawRoute,
  setMapStyle,
  fitRoute,
  useMapStore,
} from "@/stores/MapStore";
import { useGroupStore } from "@/stores/GroupStore";
import { useIsDark } from "@/lib/hooks/useIsDark";

type MapProps = {
  className?: string;
  // Show the group's whole route once it is first drawn
  fitGroupRoute?: boolean;
};

export default function Map({ className, fitGroupRoute }: MapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { attachToContainer } = useMapInit();
  const { map, isLoaded, setIsLoaded } = useMapStore();
  const group = useGroupStore((state) => state.group);
  const fitted = useRef(false);
  const dark = useIsDark();
  useUserMarkers();

  useEffect(() => {
    attachToContainer(containerRef.current);
  }, [attachToContainer]);

  // Listen for map style load
  useEffect(() => {
    if (!map) return;

    if (map.isStyleLoaded()) {
      setIsLoaded(true);
    } else {
      const onStyleLoad = () => setIsLoaded(true);
      map.on("style.load", onStyleLoad);
      return () => {
        map.off("style.load", onStyleLoad);
      };
    }
  }, [map, setIsLoaded]);

  // Follow the theme
  useEffect(() => {
    if (map) setMapStyle(dark);
  }, [map, dark]);

  // Draw or clear group route
  useEffect(() => {
    if (map && isLoaded && group?.route) {
      drawRoute(group.route, "group");
      if (fitGroupRoute && !fitted.current) fitRoute(group.route);
      fitted.current = true;
    } else clearRoute("group");
  }, [map, isLoaded, group?.route, fitGroupRoute]);

  return <div ref={containerRef} id="map-container" className={className} />;
}
