import { expect, test, vi } from "vitest";
import polyline from "@mapbox/polyline";
import type mapboxgl from "mapbox-gl";
import { fitRoute, useMapStore } from "./MapStore";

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

test.each([
  [1280, { top: 48, bottom: 48, left: 496, right: 96 }],
  [390, { top: 80, bottom: 120, left: 56, right: 56 }],
])("the whole route is shown beside the controls at %ipx", (width, padding) => {
  const fitBounds = vi.fn();
  const map = {
    getContainer: () => ({ clientWidth: width }),
    fitBounds,
  } as unknown as mapboxgl.Map;
  useMapStore.setState({ map });
  fitRoute(route);
  expect(fitBounds).toHaveBeenCalledExactlyOnceWith(
    [
      [-79.4598, 43.6503],
      [-79.3596, 43.6648],
    ],
    { padding, duration: 0 },
  );
});
