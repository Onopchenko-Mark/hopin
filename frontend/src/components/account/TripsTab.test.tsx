// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import TripsTab from "./TripsTab";

vi.mock("@/lib/apis/tripAPI", () => ({
  tripApi: { list: vi.fn(async () => ({ trips: [], nextCursor: null })) },
}));

afterEach(cleanup);

test("no trips yet sits one level below the account window's title", async () => {
  render(<TripsTab />);
  expect(
    await screen.findByRole("heading", { level: 3, name: "No trips yet" }),
  ).toBeTruthy();
});
