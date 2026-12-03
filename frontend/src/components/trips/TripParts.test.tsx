// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { MemberChip } from "./TripParts";

afterEach(cleanup);

test("a long name is cut short inside its chip, in full on hover", () => {
  const name = "x".repeat(100);
  render(<MemberChip name={name} color="#f00" className="ml-2" />);
  const label = screen.getByText(name);
  expect(label.className).toBe("truncate");
  const chip = label.parentElement!;
  expect(chip.title).toBe(name);
  const classes = chip.className.split(" ");
  for (const c of ["max-w-full", "min-w-0", "ml-2"]) {
    expect(classes).toContain(c);
  }
});
