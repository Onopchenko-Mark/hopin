// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { APP_DESCRIPTION } from "@/lib/site";
import AuthLayout from "./layout";
import SignIn from "./page";
import SignUp from "./signup/page";

const path = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  path.current = "/";
});

const renderAt = (pathname: string, page: React.ReactNode) => {
  path.current = pathname;
  return render(<AuthLayout>{page}</AuthLayout>);
};

test("the sign-in page says what HopIn is and links to the policy", () => {
  renderAt("/", <SignIn />);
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
  renderAt("/", <SignIn />);
  expect(screen.getByRole("button", { name: "Try the demo" })).toBeTruthy();
});

test("the heading follows the page", () => {
  renderAt("/", <SignIn />);
  expect(screen.getByText("Welcome Back!")).toBeTruthy();
  cleanup();
  renderAt("/signup", <SignUp />);
  expect(screen.getByText("Hello!")).toBeTruthy();
});

// The button is in the first render, so it never pops in and moves the page
test("Google sign-in shows from the first render only when configured", () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "");
  renderAt("/", <SignIn />);
  expect(screen.queryByRole("button", { name: /with Google/ })).toBeNull();
  cleanup();

  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  renderAt("/", <SignIn />);
  expect(
    // The logo is decorative, so the name is only the text
    screen.getByRole("button", { name: "Sign in with Google" }),
  ).toBeTruthy();
  cleanup();
  renderAt("/signup", <SignUp />);
  expect(
    screen.getByRole("button", { name: "Sign up with Google" }),
  ).toBeTruthy();
});

// NextAuth sends a failed or cancelled Google sign-in back here with ?error
test("a Google sign-in that did not complete says so", () => {
  window.history.replaceState(null, "", "/?error=OAuthCallback");
  renderAt("/", <SignIn />);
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
  renderAt("/", <SignIn />);
  expect(screen.getByText(message)).toBeTruthy();
  window.history.replaceState(null, "", "/");
});

test("a Google account whose email cannot be used says so", () => {
  window.history.replaceState(null, "", "/?error=GoogleEmail");
  renderAt("/", <SignIn />);
  expect(
    screen.getByText(
      "Your Google account's email address cannot be used with HopIn. Please sign up with another email.",
    ),
  ).toBeTruthy();
  window.history.replaceState(null, "", "/");
});
