// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { tripApi } from "@/lib/apis/tripAPI";
import { answer, useQuestion } from "@/lib/confirm";
import type { ActiveTrip } from "@/types/trip";
import FinishTripDialog from "./FinishTripDialog";

vi.mock("@/lib/apis/tripAPI", () => ({
  tripApi: {
    defaults: vi.fn(async () => ({ gasPrice: 1.5, fuelEfficiency: 7.8 })),
    preview: vi.fn(() => new Promise(() => {})),
    finish: vi.fn(),
  },
}));
vi.mock("@/lib/accountModal", () => ({ openAccount: vi.fn() }));

// jsdom has no showModal
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
});
afterEach(() => {
  useQuestion.setState({ asked: null });
  cleanup();
  vi.clearAllMocks();
});

const trip: ActiveTrip = {
  id: "T",
  startedAt: "",
  stops: [],
  doneStops: 0,
  revision: 0,
  resumeFrom: null,
  participants: [
    { id: "pd", name: "Dan", isDriver: true },
    { id: "pa", name: "Ann", isDriver: false },
  ].map((p) => ({
    ...p,
    removed: false,
    userId: p.name.toLowerCase(),
    avatar: null,
    color: null,
    share: null,
  })),
};

const open = async (onClose = vi.fn()) => {
  render(<FinishTripDialog groupId="G" trip={trip} onClose={onClose} />);
  // The driver's defaults fill in
  await vi.waitFor(() =>
    expect(
      (screen.getByLabelText("Gas price ($/L)") as HTMLInputElement).value,
    ).toBe("1.5"),
  );
  return onClose;
};
const button = (name: string) => screen.getByRole("button", { name });
const field = (label: string) =>
  screen.getByLabelText(label) as HTMLInputElement;

// Adds extras labelled A, B, ...
const addExtras = (n: number) => {
  for (let i = 1; i <= n; i++) {
    fireEvent.click(button("Add extra"));
    // A new row takes focus
    expect(document.activeElement).toBe(field(`Extra ${i}`));
    fireEvent.change(field(`Extra ${i}`), {
      target: { value: String.fromCharCode(64 + i) },
    });
  }
};
const remove = (i: number) => {
  act(() => button(`Remove extra ${i}`).focus());
  fireEvent.click(button(`Remove extra ${i}`));
};

test("removing an extra moves focus to the row after it", async () => {
  await open();
  addExtras(3);
  remove(1);
  expect(document.activeElement).toBe(field("Extra 1"));
  expect(field("Extra 1").value).toBe("B");
});

test("removing the last extra moves focus to the one before it", async () => {
  await open();
  addExtras(2);
  remove(2);
  expect(document.activeElement).toBe(field("Extra 1"));
  expect(field("Extra 1").value).toBe("A");
});

test("removing the only extra moves focus to Add extra", async () => {
  await open();
  addExtras(1);
  remove(1);
  expect(document.activeElement).toBe(button("Add extra"));
});

// Finishes the trip with the prefilled costs from its focused button
const finish = () => {
  act(() => button("Finish trip").focus());
  fireEvent.click(button("Finish trip"));
};

test("focus moves to the result's title once the trip is finished", async () => {
  vi.mocked(tripApi.finish).mockResolvedValue({
    ...trip,
    groupId: "G",
    status: "finished",
    finishedAt: "",
    totalMeters: 0,
    gasPrice: 1.5,
    fuelEfficiency: 7.8,
    extras: [],
    legs: [],
    computedTotalCents: 0,
    totalCents: 0,
    driverCents: 0,
  });
  await open();
  finish();
  const title = await screen.findByRole("heading", { name: "Trip finished" });
  // The effect may run just after the result shows
  await vi.waitFor(() => expect(document.activeElement).toBe(title));
});

test("a failed finish keeps the form and its focus", async () => {
  vi.mocked(tripApi.finish).mockRejectedValue(new Error("Boom"));
  await open();
  finish();
  expect((await screen.findByRole("alert")).textContent).toBe("Boom");
  expect(screen.getByRole("heading", { name: "Finish trip" })).toBeTruthy();
  expect(document.activeElement?.tagName).not.toBe("H2");
});

test("Back closes at once when nothing was changed", async () => {
  const onClose = await open();
  fireEvent.click(button("Back"));
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(useQuestion.getState().asked).toBeNull();
});

test.each([false, true])(
  "Back asks before discarding the costs typed (discard: %s)",
  async (discard) => {
    const onClose = await open();
    const override = () => field("Total override ($, optional)");
    fireEvent.change(override(), { target: { value: "20" } });
    fireEvent.click(button("Back"));
    const asked = useQuestion.getState().asked;
    expect(asked?.title).toBe("Discard this trip's costs?");
    await act(async () => answer(asked!.id, discard));
    expect(onClose).toHaveBeenCalledTimes(discard ? 1 : 0);
    if (!discard) expect(override().value).toBe("20");
  },
);
