// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import NotFound from "./not-found";

const cookieNames = vi.hoisted(() => ({ current: [] as string[] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => cookieNames.current.map((name) => ({ name, value: "x" })),
  }),
}));

afterEach(() => {
  cleanup();
  cookieNames.current = [];
});

const renderWith = async (...cookies: string[]) => {
  cookieNames.current = cookies;
  render(await NotFound());
};

test("says the page is missing and offers the demo and the home page", async () => {
  await renderWith("theme");
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
    "Page not found",
  );
  expect(screen.getByRole("button", { name: "Try the demo" })).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "Go to the home page" })
      .getAttribute("href"),
  ).toBe("/");
  expect(screen.getByRole("link", { name: "HopIn" })).toBeTruthy();
});

// Starting a demo would replace the session
test.each([
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
  "__Secure-next-auth.session-token.0",
])("a signed-in visitor (%s) is only sent back to the app", async (name) => {
  await renderWith(name);
  expect(screen.queryByRole("button", { name: "Try the demo" })).toBeNull();
  expect(
    screen.getByRole("link", { name: "Back to HopIn" }).getAttribute("href"),
  ).toBe("/");
});
