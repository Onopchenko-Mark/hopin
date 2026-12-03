// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import Button from "./Button";

afterEach(cleanup);

const classes = () => screen.getByRole("button").className.split(" ");

test("a solid button darkens on hover so its white label stays readable", () => {
  render(<Button text="Go" />);
  expect(classes()).toEqual(
    expect.arrayContaining([
      "bg-(image:--button-orange-gradient)",
      "text-white",
      "not-disabled:hover:brightness-90",
    ]),
  );
});

test("outline and ghost labels use the shade that reads in both themes", () => {
  render(<Button text="Go" variant="outline" />);
  expect(classes()).toEqual(
    expect.arrayContaining(["text-orange-700", "ring-orange-500"]),
  );
  expect(classes()).not.toContain("not-disabled:hover:brightness-90");
  cleanup();
  render(<Button text="Go" variant="outline" href="/home" />);
  expect(screen.getByRole("link").className).toContain("text-orange-700");
  cleanup();
  render(<Button text="Go" variant="ghost" />);
  expect(classes()).toContain("text-orange-700");
  expect(classes()).not.toContain("text-orange-600");
  cleanup();
  render(<Button text="Go" variant="ghost" className="text-red-700" />);
  expect(classes()).toContain("text-red-700");
  expect(classes()).not.toContain("text-orange-700");
});

// globals.css dims a disabled .btn; the variants must not hover it either
test("a disabled button gets no hover effect", () => {
  render(<Button text="Go" variant="ghost" disabled />);
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(true);
  expect(classes()).toEqual(
    expect.arrayContaining(["btn", "not-disabled:hover:bg-orange-100"]),
  );
  expect(classes()).not.toContain("hover:bg-orange-100");
});
