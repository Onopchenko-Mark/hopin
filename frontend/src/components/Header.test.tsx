// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { useUserStore } from "@/stores/UserStore";
import type { User } from "@/types/user";
import Header from "./Header";

afterEach(cleanup);

test("a long name is cut short so the crown stays in view", () => {
  const name = "B".repeat(100);
  useUserStore.setState({
    user: { id: "u", name, color: "red", isSupporter: true } as User,
  });
  render(<Header />);
  const span = screen.getByText(name);
  expect(span.title).toBe(name);
  expect(span.className).toMatch(/(^| )truncate( |$)/);
  expect(span.className).toMatch(/(^| )max-w-/);
  const button = screen.getByRole("button", { name: /Account$/ });
  expect(button.className.split(" ")).toContain("min-w-0");
});
