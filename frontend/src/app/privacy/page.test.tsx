// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import Privacy from "./page";

afterEach(cleanup);

test("the policy has its sections and the contact address", () => {
  render(<Privacy />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
    "Privacy Policy",
  );
  expect(screen.getByText(/Effective date:/)).toBeTruthy();
  for (const name of [
    "Who runs HopIn",
    "What HopIn collects and why",
    "Who else receives data",
    "Cookies and browser storage",
    "How long data is kept and how to delete it",
    "Google user data",
  ]) {
    expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
  }
  const mail = screen.getAllByRole("link", { name: "privacy@gohopin.dev" });
  expect(mail[0].getAttribute("href")).toBe("mailto:privacy@gohopin.dev");
  expect(
    screen
      .getByRole("link", { name: "Google API Services User Data Policy" })
      .getAttribute("href"),
  ).toBe("https://developers.google.com/terms/api-services-user-data-policy");
});
