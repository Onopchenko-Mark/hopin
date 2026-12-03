// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useUserStore } from "@/stores/UserStore";
import { mayLeave } from "@/lib/accountModal";
import { useQuestion } from "@/lib/confirm";
import type { User } from "@/types/user";
import ProfileTab from "./ProfileTab";

const updateProfile = vi.fn();

beforeEach(() => {
  updateProfile.mockReset().mockResolvedValue({});
  useUserStore.setState({
    user: { id: "u1", name: "Mark", email: "mark@example.com" } as User,
    updateProfile,
  });
  render(<ProfileTab />);
  fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
});
afterEach(() => {
  useQuestion.setState({ asked: null });
  cleanup();
  vi.restoreAllMocks();
});

const nameField = () => screen.getByLabelText("Username") as HTMLInputElement;
const save = () => fireEvent.click(screen.getByText("Save changes"));

test("the name field keeps what is typed, spaces and digits included", () => {
  for (const value of ["Mark ", "Mark Onopchenko", "Mark Onopchenko 2"]) {
    fireEvent.change(nameField(), { target: { value } });
    expect(nameField().value).toBe(value);
  }
});

test("an invalid name is reported on submit and not sent", async () => {
  fireEvent.change(nameField(), { target: { value: "Mark <3" } });
  expect(screen.queryByText(/may only contain/)).toBeNull();
  save();
  expect(await screen.findByText(/may only contain/)).toBeTruthy();
  expect(nameField().getAttribute("aria-invalid")).toBe("true");
  expect(updateProfile).not.toHaveBeenCalled();
});

test("a valid name is sent as the backend stores it", async () => {
  fireEvent.change(nameField(), { target: { value: "  Zo\u00eb   O'Brien " } });
  save();
  await vi.waitFor(() => expect(updateProfile).toHaveBeenCalledOnce());
  const data: FormData = updateProfile.mock.calls[0][0];
  expect(data.get("name")).toBe("Zo\u00eb O'Brien");
});

test("focus moves into the form, and back to Edit profile when it closes", () => {
  expect(document.activeElement).toBe(nameField());
  fireEvent.click(screen.getByText("Cancel"));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Edit profile" }),
  );
});

test("a changed name makes leaving ask, until it is saved or undone", async () => {
  expect(mayLeave()).toBe(true);
  fireEvent.change(nameField(), { target: { value: "Marko" } });
  expect(mayLeave()).toBeInstanceOf(Promise);
  expect(useQuestion.getState().asked?.title).toBe("Discard unsaved changes?");
  fireEvent.change(nameField(), { target: { value: "Mark" } });
  expect(mayLeave()).toBe(true);

  fireEvent.change(nameField(), { target: { value: "Marko" } });
  save();
  // The guard clears in an effect, which can run after the form closes
  await vi.waitFor(() => {
    expect(screen.getByRole("button", { name: "Edit profile" })).toBeTruthy();
    expect(mayLeave()).toBe(true);
  });
});
