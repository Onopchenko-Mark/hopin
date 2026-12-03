// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { groupApi } from "@/lib/apis/groupAPI";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { Group, User } from "@/types/user";
import HomePage from "./page";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
// The map is not part of these tests
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn() },
  Toaster: () => null,
}));
vi.mock("@/lib/apis/groupAPI", () => ({
  groupApi: { leaveGroup: vi.fn(), getUserGroup: vi.fn() },
}));

// jsdom has no showModal: open and close just flip the attribute
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

const member = (id: string): User => ({ id, name: id, color: "#000000" });
const [ann, bob] = [member("ann"), member("bob")];
const group = (owner: User, members: User[]): Group => ({
  id: "G1",
  joinCode: "ABCD-EFGH",
  owner,
  driver: null,
  members,
  route: null,
});
// A request that answers when the test says so
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const actions = useGroupStore.getState();
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  useUserStore.setState({ user: ann });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useGroupStore.setState({
    ...actions,
    group: undefined,
    loadingGroup: true,
    pendingAction: null,
  });
});

const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const inGroup = () => screen.queryByText("You're in group ABCD-EFGH");

test("offers no create or join until the user's group is known", () => {
  render(<HomePage />);
  expect(screen.getByRole("status").textContent).toBe("Loading your group...");
  expect(screen.queryByText("Share a ride")).toBeNull();
  expect(screen.queryByRole("button", { name: "Create group" })).toBeNull();

  act(() => useGroupStore.getState().setGroup(group(ann, [ann])));
  expect(inGroup()).toBeTruthy();
  // The code to share is shown; the link goes by the id
  expect(
    screen.getByRole("link", { name: "Back to group" }).getAttribute("href"),
  ).toBe("/group/G1");
  expect(screen.queryByText("Share a ride")).toBeNull();
});

test("offers create and join to someone in no group", () => {
  useGroupStore.setState({ loadingGroup: false });
  render(<HomePage />);
  expect(screen.getByText("Share a ride")).toBeTruthy();
  expect(button("Create group")).toBeTruthy();
  expect(button("Join group")).toBeTruthy();
});

test("creates one group however often it is clicked", async () => {
  const created = deferred<string | undefined>();
  const createGroup = vi.fn(() => created.promise);
  useGroupStore.setState({ loadingGroup: false, createGroup });
  render(<HomePage />);
  fireEvent.click(button("Create group"));
  fireEvent.click(button("Creating..."));
  expect(createGroup).toHaveBeenCalledOnce();
  expect(button("Creating...").disabled).toBe(true);
  await act(async () => created.resolve("ABCD-EFGH"));
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/group/ABCD-EFGH");
});

test("create can be tried again once it failed", async () => {
  useGroupStore.setState({
    loadingGroup: false,
    createGroup: async () => undefined,
  });
  render(<HomePage />);
  await act(async () => fireEvent.click(button("Create group")));
  expect(button("Create group").disabled).toBe(false);
  expect(router.push).not.toHaveBeenCalled();
});

test("joins once however often it is submitted, and again after a failure", async () => {
  let joined = deferred<string | undefined>();
  const joinGroup = vi.fn(() => joined.promise);
  useGroupStore.setState({ loadingGroup: false, joinGroup });
  render(<HomePage />);
  fireEvent.click(button("Join group"));
  fireEvent.change(screen.getByRole("textbox", { name: "Group code" }), {
    target: { value: "abcd-efgh" },
  });
  const form = screen.getByRole("textbox").closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(joinGroup).toHaveBeenCalledExactlyOnceWith("ABCD-EFGH");
  expect(button("Joining...").disabled).toBe(true);

  await act(async () => joined.resolve(undefined));
  expect(button("Join").disabled).toBe(false);
  joined = deferred();
  fireEvent.submit(form);
  await act(async () => joined.resolve("ABCD-EFGH"));
  expect(joinGroup).toHaveBeenCalledTimes(2);
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/group/ABCD-EFGH");
});

// The focused leave button goes away with the group
test("a member who leaves ends up with focus on main", async () => {
  useGroupStore.setState({
    group: group(bob, [bob, ann]),
    loadingGroup: false,
  });
  render(<HomePage />);
  const leave = button("Leave");
  leave.focus();
  await act(async () => fireEvent.click(leave));
  await waitFor(() => expect(button("Create group")).toBeTruthy());
  expect(document.activeElement).toBe(document.querySelector("main"));
});

test.each([
  ["Leave", "Make another member the owner"],
  ["Delete group", "Delete the group for everyone"],
])(
  "an owner who leaves through the dialog (%s) ends up with focus on main",
  async (confirm, choice) => {
    useGroupStore.setState({
      group: group(ann, [ann, bob]),
      loadingGroup: false,
    });
    render(<HomePage />);
    const leave = button("Leave");
    leave.focus();
    await act(async () => fireEvent.click(leave));
    fireEvent.click(screen.getByRole("radio", { name: choice }));
    const dialog = within(screen.getByRole("dialog"));
    await act(async () =>
      fireEvent.click(dialog.getByRole("button", { name: confirm })),
    );
    expect(button("Create group")).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelector("main"));
  },
);

test("leave waits for a leave or driver change in flight", () => {
  useGroupStore.setState({
    group: group(bob, [bob, ann]),
    loadingGroup: false,
    pendingAction: "becomeDriver",
  });
  render(<HomePage />);
  expect(button("Leave").disabled).toBe(true);
  act(() => useGroupStore.setState({ pendingAction: null }));
  expect(button("Leave").disabled).toBe(false);
});

test("a failed leave keeps the card and the focus", async () => {
  // A browser drops the focus of a button disabled while its action runs
  vi.mocked(groupApi.leaveGroup).mockImplementation(async () => {
    (document.activeElement as HTMLElement).blur();
    throw new Error("Offline");
  });
  vi.mocked(groupApi.getUserGroup).mockImplementation(
    async () => useGroupStore.getState().group,
  );
  useGroupStore.setState({
    group: group(bob, [bob, ann]),
    loadingGroup: false,
  });
  render(<HomePage />);
  const leave = button("Leave");
  leave.focus();
  await act(async () => fireEvent.click(leave));
  expect(inGroup()).toBeTruthy();
  expect(document.activeElement).toBe(leave);
  expect(leave.disabled).toBe(false);
});
