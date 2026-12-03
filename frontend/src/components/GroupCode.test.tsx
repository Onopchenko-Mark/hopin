// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import GroupCode from "./GroupCode";

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", {
    value,
    configurable: true,
  });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const status = () => screen.getByRole("status").textContent;
const copy = () =>
  fireEvent.click(screen.getByRole("button", { name: "Copy group code" }));

test("announces a copy, and is empty again after a moment", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn().mockResolvedValue(undefined);
  setClipboard({ writeText });
  render(<GroupCode code="ABCD-EFGH" />);
  // There before any copy, so its change is announced
  expect(status()).toBe("");
  copy();
  await vi.waitFor(() => expect(status()).toBe("Group code copied"));
  expect(writeText).toHaveBeenCalledWith("ABCD-EFGH");
  expect(
    screen.getByRole("button", { name: "Group code copied" }),
  ).toBeTruthy();

  act(() => vi.advanceTimersByTime(2000));
  expect(status()).toBe("");
  expect(screen.getByRole("button", { name: "Copy group code" })).toBeTruthy();
});

test.each([
  ["refused", { writeText: vi.fn().mockRejectedValue(new Error("denied")) }],
  ["missing", undefined],
])("announces a failed copy when the clipboard is %s", async (_, clipboard) => {
  setClipboard(clipboard);
  render(<GroupCode code="ABCD-EFGH" />);
  copy();
  await vi.waitFor(() =>
    expect(status()).toBe("Could not copy the group code"),
  );
  expect(screen.getByRole("button", { name: "Copy group code" })).toBeTruthy();
});
