// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fetchMapboxPlaces, type PlaceFeature } from "@/lib/apis/placesAPI";
import LocationInput from "./LocationInput";

vi.mock("@/lib/apis/placesAPI", () => ({ fetchMapboxPlaces: vi.fn() }));

const place = (id: string, name: string): PlaceFeature => ({
  id,
  text: name,
  place_name: `${name}, Toronto`,
  center: [-79.4, 43.6],
});
const places = ["a", "b", "c", "d", "e"].map((id) => place(id, `Place ${id}`));

const onSelect = vi.fn();
const input = () => screen.getByRole("combobox") as HTMLInputElement;
const type = (value: string) =>
  fireEvent.change(input(), { target: { value } });
const key = (key: string) => fireEvent.keyDown(input(), { key });
// Runs out the debounce and lets the search's answer land
const wait = (ms = 300) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(fetchMapboxPlaces).mockReset();
  vi.mocked(fetchMapboxPlaces).mockResolvedValue({ features: places });
  onSelect.mockReset();
  render(<LocationInput placeholder="Enter destination" onSelect={onSelect} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("typing and waiting lists the suggestions", async () => {
  type("tim hor");
  await wait();
  expect(fetchMapboxPlaces).toHaveBeenCalledWith("tim hor", undefined);
  expect(screen.getAllByRole("option")).toHaveLength(5);
});

test.each([
  ["a blur", () => fireEvent.blur(input())],
  ["Escape", () => key("Escape")],
])("%s before the debounce ends keeps the list closed", async (_, close) => {
  type("tim hor");
  await wait(100);
  close();
  await wait(500);
  expect(fetchMapboxPlaces).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("a pick before the debounce ends keeps the list closed", async () => {
  type("Tim");
  await wait();
  type("Tim H");
  key("ArrowDown");
  key("Enter");
  await wait(500);
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledWith(
    expect.objectContaining({ id: "a", address: "Place a, Toronto" }),
  );
  expect(input().value).toBe("Place a, Toronto");
  expect(fetchMapboxPlaces).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("unmounting before the debounce ends does not search", async () => {
  type("tim hor");
  await wait(100);
  cleanup();
  await wait(500);
  expect(fetchMapboxPlaces).not.toHaveBeenCalled();
});

test("a pick does not search for the picked place's name", async () => {
  type("Place");
  await wait();
  fireEvent.click(screen.getAllByRole("option")[1]);
  await wait(500);
  expect(onSelect).toHaveBeenCalledWith(
    expect.objectContaining({ id: "b", address: "Place b, Toronto" }),
  );
  expect(input().value).toBe("Place b, Toronto");
  expect(fetchMapboxPlaces).toHaveBeenCalledTimes(1);
});

test("the edit after picking the place already typed still searches", async () => {
  type("Place a, Toronto");
  await wait();
  fireEvent.click(screen.getAllByRole("option")[0]);
  await wait();
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(fetchMapboxPlaces).toHaveBeenCalledTimes(1);

  type("Place a, Toront");
  await wait();
  expect(fetchMapboxPlaces).toHaveBeenLastCalledWith(
    "Place a, Toront",
    undefined,
  );
  expect(screen.getByRole("listbox")).toBeTruthy();
});

test("the arrow keys scroll the highlighted option into view", async () => {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  try {
    type("Place");
    await wait();
    expect(scrollIntoView).not.toHaveBeenCalled();

    const options = screen.getAllByRole("option");
    for (let i = 0; i < 4; i++) key("ArrowDown");
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(options[3]);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest" });

    key("ArrowUp");
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(options[2]);

    key("Enter");
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "c" }));
  } finally {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  }
});

// jsdom does no stacking, so this guards the class that keeps the list
// above the phone's member sheet (z-20)
test("the suggestions sit above the phone's member sheet", async () => {
  type("main");
  await wait();
  const classes = screen.getByRole("listbox").className.split(" ");
  expect(classes).toContain("z-30");
  expect(classes).not.toContain("z-20");
});
