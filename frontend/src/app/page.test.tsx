// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { APP_DESCRIPTION } from "@/lib/site";
import SignIn from "./page";

vi.mock("@/lib/hooks/useGoogleSignIn", () => ({
  useGoogleSignIn: () => false,
}));

afterEach(cleanup);

test("the sign-in page says what HopIn is and links to the policy", () => {
  render(<SignIn />);
  expect(screen.getByText(APP_DESCRIPTION)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Privacy" }).getAttribute("href"),
  ).toBe("/privacy");
  const github = screen.getByRole("link", { name: "GitHub" });
  expect(github.getAttribute("href")).toBe(
    "https://github.com/Onopchenko-Mark/hopin",
  );
  expect(github.getAttribute("rel")).toBe("noopener noreferrer");
});

test("the sign-in page offers the demo", () => {
  render(<SignIn />);
  expect(screen.getByRole("button", { name: "Try the demo" })).toBeTruthy();
});
