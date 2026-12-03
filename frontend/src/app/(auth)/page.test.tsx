// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SOURCE_URL } from "@/lib/site";
import AuthLayout from "./layout";
import SignIn from "./page";
import SignUp from "./signup/page";

// next/image needs the size Next.js reads from the file at build time
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt }: { alt: string }) => <img alt={alt} />,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const renderIn = (page: React.ReactNode) =>
  render(<AuthLayout>{page}</AuthLayout>);

test("the landing page says what HopIn is, who built it and links to the policy", () => {
  renderIn(<SignIn />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
    "Plan carpools on a live map",
  );
  for (const name of [
    "A live map for the group",
    "One route past every pickup",
    "A fair split of every trip",
  ]) {
    expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
  }
  expect(screen.getByText(/Built by Mark Onopchenko/)).toBeTruthy();
  const source = screen.getByRole("link", { name: "source on GitHub" });
  expect(source.getAttribute("href")).toBe(SOURCE_URL);
  expect(source.getAttribute("rel")).toBe("noopener noreferrer");
  expect(
    screen.getByRole("link", { name: "Privacy" }).getAttribute("href"),
  ).toBe("/privacy");
  expect(
    screen.getByRole("link", { name: "GitHub" }).getAttribute("href"),
  ).toBe(SOURCE_URL);
  // One screenshot per theme, each described
  expect(
    screen.getAllByRole("img").map((img) => img.getAttribute("alt")),
  ).toEqual([expect.stringMatching(/^A driver's group/), expect.any(String)]);
});

// The demo is offered once, outside the card, on both pages
test.each([
  ["sign-in", <SignIn key="in" />],
  ["sign-up", <SignUp key="up" />],
])("the %s page offers the demo once", (_, page) => {
  renderIn(page);
  expect(screen.getAllByRole("button", { name: "Try the demo" })).toHaveLength(
    1,
  );
});

test("the card is headed by what it does", () => {
  renderIn(<SignIn />);
  expect(
    screen.getByRole("heading", { level: 2, name: "Sign in" }),
  ).toBeTruthy();
  cleanup();
  renderIn(<SignUp />);
  expect(
    screen.getByRole("heading", { level: 2, name: "Create your account" }),
  ).toBeTruthy();
});

// The button is in the first render, so it never pops in and moves the page
test("Google sign-in shows from the first render only when configured", () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  renderIn(<SignIn />);
  expect(screen.queryByRole("button", { name: /with Google/ })).toBeNull();
  cleanup();

  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  renderIn(<SignIn />);
  expect(
    // The logo is decorative, so the name is only the text
    screen.getByRole("button", { name: "Sign in with Google" }),
  ).toBeTruthy();
  cleanup();
  renderIn(<SignUp />);
  expect(
    screen.getByRole("button", { name: "Sign up with Google" }),
  ).toBeTruthy();
});

// NextAuth sends a failed or cancelled Google sign-in back here with ?error
test("a Google sign-in that did not complete says so", () => {
  window.history.replaceState(null, "", "/?error=OAuthCallback");
  renderIn(<SignIn />);
  expect(
    screen.getByText("Google sign-in did not complete. Please try again."),
  ).toBeTruthy();
  window.history.replaceState(null, "", "/");
});

// A demo has no password, so it is not asked to sign in again
test.each([
  ["1", "Your session has expired. Please sign in again."],
  [
    "demo",
    "Your demo has ended. Start a new one or sign up to keep using HopIn.",
  ],
])("an ended session (expired=%s) says why", (expired, message) => {
  window.history.replaceState(null, "", `/?expired=${expired}`);
  renderIn(<SignIn />);
  expect(screen.getByText(message)).toBeTruthy();
  window.history.replaceState(null, "", "/");
});

test("a Google account whose email cannot be used says so", () => {
  window.history.replaceState(null, "", "/?error=GoogleEmail");
  renderIn(<SignIn />);
  expect(
    screen.getByText(
      "Your Google account's email address cannot be used with HopIn. Please sign up with another email.",
    ),
  ).toBeTruthy();
  window.history.replaceState(null, "", "/");
});
