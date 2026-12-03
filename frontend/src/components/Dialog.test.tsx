// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
import Dialog from "./Dialog";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
afterEach(cleanup);

const classes = (className?: string) => {
  render(
    <Dialog labelledBy="t" onClose={() => {}} className={className}>
      <h2 id="t">T</h2>
    </Dialog>,
  );
  return screen.getByRole("dialog").className;
};

// The gray tokens turn light in dark mode, so the veil is a fixed black
test("the backdrop dims the page in either theme", () => {
  const merged = classes();
  expect(merged).toContain("backdrop:bg-black/30");
  expect(merged).not.toContain("backdrop:bg-gray-");
});

test("a caller's backdrop replaces the default", () => {
  const merged = classes("backdrop:bg-black/50");
  expect(merged).toContain("backdrop:bg-black/50");
  expect(merged).not.toContain("backdrop:bg-black/30");
});
