// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import PrivacyPolicy from "@/components/PrivacyPolicy";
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

test.each([
  [false, 2, 3],
  [true, 3, 4],
])(
  "nested (%s), sections are h%i and subsections h%i",
  (nested, section, subsection) => {
    render(<PrivacyPolicy nested={nested} />);
    const levels = (level: number) =>
      screen.queryAllByRole("heading", { level }).map((h) => h.textContent);
    expect(levels(section)).toContain("Who runs HopIn");
    expect(levels(subsection)).toContain("Your account");
    for (const level of [1, 2, 3, 4, 5].filter(
      (l) => l !== section && l !== subsection,
    )) {
      expect(levels(level)).toEqual([]);
    }
  },
);
