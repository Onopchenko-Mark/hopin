// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import toast from "react-hot-toast";
import { groupApi } from "@/lib/apis/groupAPI";
import {
  addGroupMember,
  removeGroupMember,
  setActiveTrip,
  useGroupStore,
} from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { ActiveTrip } from "@/types/trip";
import type { User } from "@/types/user";
import { useLeaveGroup } from "./LeaveGroupDialog";

vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn() },
  Toaster: () => null,
}));
vi.mock("@/lib/apis/groupAPI", () => ({
  groupApi: { leaveGroup: vi.fn(), getUserGroup: vi.fn() },
}));

// jsdom has no showModal: open and close just flip the attribute, and close
// fires the close event as a browser does
const showModal = vi.fn(function (this: HTMLDialogElement) {
  this.open = true;
});
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

const member = (id: string): User => ({ id, name: id, color: "#000000" });
const [ann, bob, cat] = [member("ann"), member("bob"), member("cat")];

// Ann owns the group and is looking at it
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  useUserStore.setState({ user: ann });
  useGroupStore.setState({
    pendingAction: null,
    group: {
      id: "G",
      joinCode: "JOIN-CODE",
      owner: ann,
      driver: bob,
      members: [ann, bob, cat],
      route: null,
      activeTrip: null,
    },
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const Host = () => {
  const { leave, dialog } = useLeaveGroup();
  return (
    <>
      <button onClick={leave}>Leave group</button>
      {dialog}
    </>
  );
};
const open = async () => {
  render(<Host />);
  await act(async () => {
    fireEvent.click(screen.getByText("Leave group"));
  });
};
const dialog = () => screen.queryByRole("dialog");
const select = () =>
  screen.getByRole("combobox", { name: "New owner" }) as HTMLSelectElement;
const deleteChoice = () =>
  screen.getByRole("radio", { name: "Delete the group for everyone" });

test("does not open again by itself once the others left", async () => {
  await open();
  expect(dialog()).toBeTruthy();
  expect(showModal).toHaveBeenCalledOnce();
  act(() => {
    removeGroupMember("bob");
    removeGroupMember("cat");
  });
  expect(dialog()).toBeNull();
  expect(groupApi.leaveGroup).not.toHaveBeenCalled();

  act(() => addGroupMember(member("dan")));
  expect(dialog()).toBeNull();
  expect(showModal).toHaveBeenCalledOnce();

  // Asked again, it opens as usual
  await act(async () => {
    fireEvent.click(screen.getByText("Leave group"));
  });
  expect(dialog()).toBeTruthy();
  expect(showModal).toHaveBeenCalledTimes(2);
});

test("leaves at once when the others left meanwhile", async () => {
  await open();
  act(() => {
    removeGroupMember("bob");
    removeGroupMember("cat");
  });
  await act(async () => {
    fireEvent.click(screen.getByText("Leave group"));
  });
  expect(groupApi.leaveGroup).toHaveBeenCalledExactlyOnceWith("G", undefined);
  expect(dialog()).toBeNull();
});

test("falls back to the first member when the picked one leaves", async () => {
  await open();
  fireEvent.change(select(), { target: { value: "cat" } });
  act(() => removeGroupMember("cat"));
  expect(select().value).toBe("bob");
});

test("warns that deleting the group cancels the trip in progress", async () => {
  await open();
  const warning = () => screen.queryByText(/cancels the trip in progress/);
  fireEvent.click(deleteChoice());
  expect(warning()).toBeNull();

  act(() => setActiveTrip({ id: "T1" } as ActiveTrip));
  expect(warning()).toBeTruthy();
  // Handing the group over leaves the trip alone
  fireEvent.click(
    screen.getByRole("radio", { name: "Make another member the owner" }),
  );
  expect(warning()).toBeNull();

  fireEvent.click(deleteChoice());
  vi.mocked(groupApi.leaveGroup).mockResolvedValue(undefined as never);
  await act(async () => {
    fireEvent.click(screen.getByText("Delete group"));
  });
  expect(groupApi.leaveGroup).toHaveBeenCalledExactlyOnceWith("G", {
    action: "delete",
  });
  expect(dialog()).toBeNull();
  expect(useGroupStore.getState().group).toBeUndefined();
});

test("stays open with the choice made when leaving fails", async () => {
  // A browser drops the focus of a button disabled while its action runs
  vi.mocked(groupApi.leaveGroup).mockImplementation(async () => {
    (document.activeElement as HTMLElement).blur();
    throw new Error("Offline");
  });
  vi.mocked(groupApi.getUserGroup).mockImplementation(
    async () => useGroupStore.getState().group,
  );
  await open();
  fireEvent.change(select(), { target: { value: "cat" } });
  screen.getByRole("button", { name: "Leave" }).focus();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
  });
  expect(groupApi.leaveGroup).toHaveBeenCalledWith("G", {
    action: "transfer",
    newOwnerId: "cat",
  });
  expect(dialog()).toBeTruthy();
  expect(toast.error).toHaveBeenCalledWith("Offline");
  expect(select().value).toBe("cat");
  const confirm = screen.getByRole("button", { name: "Leave" });
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
  expect(document.activeElement).toBe(confirm);

  fireEvent.click(deleteChoice());
  await act(async () => {
    fireEvent.click(screen.getByText("Delete group"));
  });
  expect(dialog()).toBeTruthy();
  expect((deleteChoice() as HTMLInputElement).checked).toBe(true);
});
