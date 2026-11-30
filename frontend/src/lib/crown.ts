// The supporter crown, in a 24 x 24 box: gold with a dark amber outline, so it
// reads on white cards, on map tiles and on the orange bars alike. Shared by
// the React badge and the map markers, which are built without React.
export const CROWN = {
  viewBox: "0 0 24 24",
  fill: "#fbbf24",
  stroke: "#92400e",
  // The crown's outline, then the band across its base
  paths: ["M4.5 19 3 8.5l5 4.5L12 5l4 8 5-4.5L19.5 19Z", "M5 16h14"],
  // A jewel on each point
  jewels: [
    [3, 8.5],
    [12, 5],
    [21, 8.5],
  ],
  label: "Supporter",
} as const;
