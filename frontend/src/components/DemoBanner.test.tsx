// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useUserStore } from "@/stores/UserStore";
import DemoBanner from "./DemoBanner";

afterEach(cleanup);

const signOut = vi.fn();
const expiresAt = "2026-12-02T15:30:00.000Z";

test("a demo visitor sees when the demo is deleted and can end it to sign up", () => {
  useUserStore.setState({
    user: { id: "v", name: "Visitor", color: "red", demoExpiresAt: expiresAt },
    signOut,
  });
  render(<DemoBanner />);
  const when = new Date(expiresAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  expect(screen.getByRole("status").textContent).toContain(
    `This is a demo account. It and everything in it will be deleted on ${when}.`,
  );
  fireEvent.click(screen.getByRole("button", { name: /sign up/ }));
  expect(signOut).toHaveBeenCalledExactlyOnceWith("/signup");
});

test("an account shows no banner", () => {
  useUserStore.setState({
    user: { id: "u", name: "Ann", color: "red", demoExpiresAt: null },
  });
  const { container } = render(<DemoBanner />);
  expect(container.innerHTML).toBe("");
});
