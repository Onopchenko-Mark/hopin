// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useGroupStore } from "@/stores/GroupStore";
import { answer, useQuestion } from "@/lib/confirm";
import type { ActiveTrip } from "@/types/trip";
import { useUserStore } from "@/stores/UserStore";
import type { User } from "@/types/user";
import MemberOverview from "./MemberOverview";

const actions = useGroupStore.getState();
afterEach(() => {
  cleanup();
  useGroupStore.setState({ ...actions, pendingAction: null });
});

const member = (name: string): User => ({
  id: name.toLowerCase(),
  name,
  color: "#123456",
});
const [ann, bob] = [member("Ann"), member("Bob")];

// Ann owns a group of two and is looking at it as me
const show = (me: User, members: User[], driver: User | null = null) => {
  act(() => {
    useUserStore.setState({ user: me });
    useGroupStore.setState({
      group: {
        id: "ABCD-EFGH",
        owner: members[0],
        driver,
        members,
        route: null,
      },
    });
  });
  // As on the group page, where <main> takes focus (see focusMain)
  render(
    <main tabIndex={-1}>
      <MemberOverview />
    </main>,
  );
};
const setDriver = (driver: User | null) =>
  useGroupStore.setState((s) => ({ group: { ...s.group!, driver } }));

test("a supporter has a crown next to their name, others do not", () => {
  show(bob, [{ ...ann, isSupporter: true }, bob]);
  const crowns = screen.getAllByRole("img", { name: "Supporter" });
  expect(crowns).toHaveLength(1);
  expect(crowns[0].parentElement?.textContent).toBe("AnnSupporter");
});

test("there is nothing to upgrade, however many members there are", () => {
  const many = ["C", "D", "E", "F", "G"].map(member);
  show(ann, [ann, bob, ...many]);
  expect(screen.getByText("Members (7)")).toBeTruthy();
  expect(screen.queryByText(/upgrade|subscribe|full/i)).toBeNull();
  expect(screen.queryByRole("img", { name: "Supporter" })).toBeNull();
});

test("driver changes wait for the one in flight", () => {
  show(ann, [ann, bob]);
  const become = () =>
    screen.getByRole("button", {
      name: "Become the driver",
    }) as HTMLButtonElement;
  expect(become().disabled).toBe(false);
  act(() => useGroupStore.setState({ pendingAction: "becomeDriver" }));
  expect(become().disabled).toBe(true);

  act(() => setDriver(ann));
  const stop = screen.getByRole("button", { name: "Stop driving" });
  expect((stop as HTMLButtonElement).disabled).toBe(true);
  act(() => useGroupStore.setState({ pendingAction: null }));
  expect((stop as HTMLButtonElement).disabled).toBe(false);
});

test("focus moves to main when becoming or no longer being the driver", async () => {
  useGroupStore.setState({
    becomeDriver: async () => {
      setDriver(ann);
      return true;
    },
    unbecomeDriver: async () => setDriver(null),
  });
  show(ann, [ann, bob]);
  const main = document.querySelector("main")!;
  const become = screen.getByRole("button", { name: "Become the driver" });
  become.focus();
  fireEvent.click(become);
  await waitFor(() => expect(document.activeElement).toBe(main));

  const stop = screen.getByRole("button", { name: "Stop driving" });
  stop.focus();
  fireEvent.click(stop);
  await waitFor(() => expect(document.activeElement).toBe(main));
});

test("focus stays on a driver button that stays", async () => {
  // A browser drops the focus of a button disabled while its action runs
  const becomeDriver = vi.fn(async () => {
    (document.activeElement as HTMLElement).blur();
    return false;
  });
  useGroupStore.setState({ becomeDriver });
  show(ann, [ann, bob]);
  const become = screen.getByRole("button", { name: "Become the driver" });
  become.focus();
  fireEvent.click(become);
  await waitFor(() => expect(becomeDriver).toHaveBeenCalled());
  await act(async () => {});
  expect(document.activeElement).toBe(become);
});

test("declining to cancel the trip keeps the driver and the focus", async () => {
  const unbecomeDriver = vi.fn(async () => {});
  useGroupStore.setState({ unbecomeDriver });
  show(ann, [ann, bob], ann);
  act(() =>
    useGroupStore.setState((s) => ({
      group: { ...s.group!, activeTrip: { id: "T1" } as ActiveTrip },
    })),
  );
  const stop = screen.getByRole("button", { name: "Stop driving" });
  stop.focus();
  fireEvent.click(stop);
  const asked = useQuestion.getState().asked!;
  await act(async () => answer(asked.id, false));
  expect(unbecomeDriver).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(stop);
});

test("focus moved elsewhere meanwhile stays there", async () => {
  const other = document.createElement("button");
  document.body.append(other);
  useGroupStore.setState({
    becomeDriver: async () => {
      other.focus();
      setDriver(ann);
      return true;
    },
  });
  show(ann, [ann, bob]);
  const become = screen.getByRole("button", { name: "Become the driver" });
  become.focus();
  fireEvent.click(become);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Stop driving" })).toBeTruthy(),
  );
  await act(async () => {});
  expect(document.activeElement).toBe(other);
  other.remove();
});

// Wide screens show the scrollbar, so more members below are not hidden
test("the member list hides its scrollbar only on phones", () => {
  show(ann, [ann, bob]);
  const list = screen.getByText("Bob").closest(".overflow-y-auto")!;
  const classes = list.className.split(" ");
  expect(classes).toContain("max-md:scrollbar-hidden");
  expect(classes).not.toContain("scrollbar-hidden");
});

test("a member without a location says so instead of a map button", () => {
  const located = { ...bob, location: { latitude: 1, longitude: 1 } };
  show(ann, [ann, located]);
  expect(
    screen.getByRole("button", { name: "Show Bob on the map" }),
  ).toBeTruthy();
  expect(screen.getAllByText("Location not shared")).toHaveLength(1);
  expect(
    screen.queryByRole("button", { name: "Show you on the map" }),
  ).toBeNull();
});
