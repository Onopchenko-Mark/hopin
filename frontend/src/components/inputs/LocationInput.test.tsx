// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import LocationInput from "./LocationInput";

vi.mock("@/lib/apis/placesAPI", () => ({
  fetchMapboxPlaces: async () => ({
    features: [
      {
        id: "p1",
        text: "Main St",
        place_name: "Main St, Town",
        center: [-79.4, 43.6],
      },
    ],
  }),
}));

afterEach(cleanup);

// jsdom does no stacking, so this guards the class that keeps the list
// above the phone's member sheet (z-20)
test("the suggestions sit above the phone's member sheet", async () => {
  render(<LocationInput placeholder="Enter destination" onSelect={vi.fn()} />);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "main" } });
  const classes = (await screen.findByRole("listbox")).className.split(" ");
  expect(classes).toContain("z-30");
  expect(classes).not.toContain("z-20");
});
