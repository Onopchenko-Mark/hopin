// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useGroupStore } from "@/stores/GroupStore";
import type { Group } from "@/types/user";
import GroupPage from "./page";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ id: "X" }),
}));
// The map and the panels are not part of these tests
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./Controls/PassengerControls", () => ({ default: () => null }));
vi.mock("./Controls/DriverControls", () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useGroupStore.setState({
    group: undefined,
    loadingGroup: true,
    pendingAction: null,
  });
});

const group = (id: string) =>
  ({
    id,
    owner: null,
    driver: null,
    members: [],
    route: null,
  }) as never as Group;

// Replaced, so Back does not keep returning to a group the user left
test("without a group it goes home in place of the group's page", () => {
  useGroupStore.setState({ group: group("X"), loadingGroup: false });
  render(<GroupPage />);
  expect(router.replace).not.toHaveBeenCalled();
  act(() => useGroupStore.getState().setGroup(undefined));
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/home");
  expect(router.push).not.toHaveBeenCalled();
});

test("a stale group id is replaced with the user's group", () => {
  useGroupStore.setState({ group: group("Y"), loadingGroup: false });
  render(<GroupPage />);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/group/Y");
  expect(router.push).not.toHaveBeenCalled();
});

test("waits for the group to load", () => {
  render(<GroupPage />);
  expect(screen.getByText("Loading group information...")).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

test("leaving waits for a leave or driver change in flight", () => {
  useGroupStore.setState({
    group: group("X"),
    loadingGroup: false,
    pendingAction: "leave",
  });
  render(<GroupPage />);
  const leave = screen.getByRole("button", { name: "Leave group" });
  expect((leave as HTMLButtonElement).disabled).toBe(true);
  act(() => useGroupStore.setState({ pendingAction: null }));
  expect((leave as HTMLButtonElement).disabled).toBe(false);
});
