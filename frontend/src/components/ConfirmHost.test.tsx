// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import Dialog from "@/components/Dialog";
import { confirmDialog, useQuestion } from "@/lib/confirm";
import ConfirmHost from "./ConfirmHost";

const where = vi.hoisted(() => ({ path: "/home" }));
vi.mock("next/navigation", () => ({
  usePathname: () => where.path,
  useSearchParams: () => new URLSearchParams(),
}));

// jsdom has no showModal: open and close just flip the attribute, and close
// fires the close event as a browser does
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
afterEach(() => {
  cleanup();
  useQuestion.setState({ asked: null });
});

const ask = (title: string) =>
  confirmDialog({ title, message: "Sure?", confirmText: "Yes" });

test("the buttons answer the question, and a newer one replaces it", async () => {
  render(<ConfirmHost />);
  const yes = ask("Delete it?");
  fireEvent.click(await screen.findByText("Yes"));
  await expect(yes).resolves.toBe(true);
  expect(screen.queryByText("Delete it?")).toBeNull();

  const first = ask("First");
  const second = ask("Second");
  await expect(first).resolves.toBe(false);
  fireEvent.click(await screen.findByText("Cancel"));
  await expect(second).resolves.toBe(false);
  expect(screen.queryByText("Second")).toBeNull();
});

test("Escape on a dialog with mayClose closes it only once confirmed", async () => {
  const onClose = vi.fn();
  render(
    <>
      <Dialog labelledBy="t" onClose={onClose} mayClose={() => ask("Discard?")}>
        <h2 id="t">Form</h2>
      </Dialog>
      <ConfirmHost />
    </>,
  );
  const form = screen.getByText("Form").closest("dialog")!;

  // Held back: the browser would otherwise close it before the answer
  expect(fireEvent.keyDown(form, { key: "Escape" })).toBe(false);
  fireEvent.click(await screen.findByText("Cancel"));
  await vi.waitFor(() => expect(screen.queryByText("Discard?")).toBeNull());
  expect(form.open).toBe(true);
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.keyDown(form, { key: "Escape" });
  fireEvent.click(await screen.findByText("Yes"));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(form.open).toBe(false);
});

test("a dialog without mayClose leaves Escape to the browser", () => {
  render(
    <Dialog labelledBy="t" onClose={() => {}}>
      <h2 id="t">Plain</h2>
    </Dialog>,
  );
  const dialog = screen.getByText("Plain").closest("dialog")!;
  expect(fireEvent.keyDown(dialog, { key: "Escape" })).toBe(true);
});

test("leaving the page the question was asked on answers no", async () => {
  const { rerender } = render(<ConfirmHost />);
  const answered = ask("Discard?");
  await screen.findByText("Discard?");
  where.path = "/group/ABCD-EFGH";
  rerender(<ConfirmHost />);
  await expect(answered).resolves.toBe(false);
  expect(screen.queryByText("Discard?")).toBeNull();
  where.path = "/home";
});
