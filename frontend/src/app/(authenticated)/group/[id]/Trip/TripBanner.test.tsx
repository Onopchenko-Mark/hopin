// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  endActiveTrip,
  updateActiveTrip,
  useGroupStore,
} from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import { tripApi } from "@/lib/apis/tripAPI";
import type { ActiveTrip, Participant, Trip } from "@/types/trip";
import type { User } from "@/types/user";
import TripBanner from "./TripBanner";

vi.mock("@/lib/apis/tripAPI", () => ({
  tripApi: { defaults: vi.fn(), preview: vi.fn(), finish: vi.fn() },
}));

// jsdom has no showModal
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
beforeEach(() => {
  vi.mocked(tripApi.defaults).mockResolvedValue({
    gasPrice: null,
    fuelEfficiency: null,
  });
  vi.mocked(tripApi.preview).mockReturnValue(new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const person = (name: string, isDriver = false): Participant => ({
  id: `p-${name}`,
  isDriver,
  removed: false,
  userId: name.toLowerCase(),
  name,
  avatar: null,
  color: null,
  share: null,
});
const [dan, ben, eve, fay] = [
  person("Dan", true),
  person("Ben"),
  person("Eve"),
  person("Fay"),
];
const trip = (...participants: Participant[]): ActiveTrip => ({
  id: "T",
  startedAt: "",
  stops: [],
  doneStops: 0,
  revision: 0,
  resumeFrom: null,
  participants,
});

// Dan drives Ben and Eve and has the finish dialog open
const openDialog = () => {
  const me: User = { id: "dan", name: "Dan", color: "#000000" };
  act(() => {
    useUserStore.setState({ user: me });
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: me,
        driver: me,
        members: [me],
        route: null,
        activeTrip: trip(dan, ben, eve),
      },
    });
  });
  render(<TripBanner />);
  fireEvent.click(screen.getByText("Finish trip"));
};
const came = (name: string) =>
  screen.queryByRole<HTMLInputElement>("checkbox", { name })?.checked;
const fillCosts = () => {
  fireEvent.change(screen.getByLabelText("Gas price ($/L)"), {
    target: { value: "1.5" },
  });
  fireEvent.change(screen.getByLabelText("Fuel efficiency (L/100km)"), {
    target: { value: "8" },
  });
};

test("a rider who joins while the dialog is open shows up, as having come", () => {
  openDialog();
  fillCosts();
  act(() => updateActiveTrip({ ...trip(dan, ben, eve, fay), revision: 1 }));
  expect(came("Fay")).toBe(true);
  // What was typed stays
  expect(screen.getByLabelText<HTMLInputElement>("Gas price ($/L)").value).toBe(
    "1.5",
  );
});

test("a rider taken off the trip is no longer sent as not having come", async () => {
  openDialog();
  fireEvent.click(screen.getByRole("checkbox", { name: "Eve" }));
  expect(came("Eve")).toBe(false);
  act(() => updateActiveTrip({ ...trip(dan, ben), revision: 1 }));
  expect(came("Eve")).toBeUndefined();
  fillCosts();
  // The preview waits for the inputs to be still
  await waitFor(
    () =>
      expect(tripApi.preview).toHaveBeenLastCalledWith(
        "G",
        expect.objectContaining({ removeParticipantIds: [] }),
      ),
    { timeout: 3000 },
  );
});

test("once the trip has ended the dialog keeps its last riders", () => {
  openDialog();
  act(() => updateActiveTrip({ ...trip(dan, ben, eve, fay), revision: 1 }));
  // The event of the end may arrive before the answer to finishing it
  act(() => endActiveTrip("T"));
  expect(came("Fay")).toBe(true);
});

test("the result stays shown once the trip has ended", async () => {
  openDialog();
  fillCosts();
  vi.mocked(tripApi.finish).mockResolvedValue({
    id: "T",
    participants: [],
    legs: [],
    extras: [],
  } as unknown as Trip);
  await act(async () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Finish trip" })[1]),
  );
  act(() => endActiveTrip("T"));
  expect(screen.getByRole("heading", { name: "Trip finished" })).toBeTruthy();
});
