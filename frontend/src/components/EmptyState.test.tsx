// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import EmptyState from "./EmptyState";

afterEach(cleanup);

test("its title is an h2 by default", () => {
  render(<EmptyState title="Nothing">body</EmptyState>);
  expect(
    screen.getByRole("heading", { level: 2, name: "Nothing" }),
  ).toBeTruthy();
});

test("its title can sit one level lower, under a dialog's title", () => {
  render(
    <EmptyState title="Nothing" Heading="h3">
      body
    </EmptyState>,
  );
  expect(
    screen.getByRole("heading", { level: 3, name: "Nothing" }),
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
});
