// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import ControlsLayout from "./ControlsLayout";

afterEach(cleanup);

// jsdom does no layout, so this only guards the classes that let the column
// scroll on short wide screens (phones held sideways)
test("the column scrolls on short wide screens", () => {
  const { container } = render(<ControlsLayout>x</ControlsLayout>);
  const classes = (container.firstChild as HTMLElement).className.split(" ");
  expect(classes).toContain("short:overflow-y-auto");
});
