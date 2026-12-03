import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Socket } from "socket.io-client";
import toast from "react-hot-toast";
import { getUserGroup, useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { ActiveTrip } from "@/types/trip";
import type { User } from "@/types/user";
import { SocketEvents } from "./socketEvents";
import { initSocketHandlers } from "./initSocketHandlers";
import { applyShare, resyncTrips } from "@/stores/TripStore";
import { userApi } from "@/lib/apis/userAPI";
import { groupApi } from "@/lib/apis/groupAPI";

vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("@/stores/MapStore", () => ({ clearRoute: vi.fn() }));
vi.mock("@/lib/apis/groupAPI", () => ({
  groupApi: {
    unbecomeDriver: vi.fn(),
    leaveGroup: vi.fn(),
    getUserGroup: vi.fn(),
  },
}));
vi.mock("@/stores/UserStore", async () => {
  const { create } = await import("zustand");
  return { useUserStore: create(() => ({}) as { user?: User }) };
});
vi.mock("@/lib/apis/userAPI", () => ({
  userApi: { updateLocation: vi.fn(() => Promise.resolve()) },
}));
vi.mock("@/stores/TripStore", () => ({
  applyShare: vi.fn(),
  resyncTrips: vi.fn(),
  tripFinished: vi.fn(),
}));

// A socket whose handlers the test calls as the server would
const handlers: Record<string, (payload: unknown) => void> = {};
initSocketHandlers({
  on: (event: string, fn: (payload: unknown) => void) => {
    handlers[event] = fn;
  },
} as unknown as Socket);

const dana: User = { id: "dana", name: "Dana", color: "#000000" };
const tripDrivenBy = (id: string, userId: string): ActiveTrip => ({
  id,
  startedAt: "2026-11-30T10:00:00Z",
  stops: [],
  doneStops: 0,
  revision: 0,
  resumeFrom: null,
  participants: [
    {
      id: `p-${userId}`,
      isDriver: true,
      removed: false,
      userId,
      name: userId,
      avatar: null,
      color: null,
      share: null,
    },
  ],
});
const inGroupWith = (activeTrip: ActiveTrip | null) =>
  useGroupStore.setState({
    group: {
      id: "G",
      joinCode: "JOIN-CODE",
      owner: dana,
      driver: dana,
      members: [dana],
      route: null,
      activeTrip,
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  useUserStore.setState({ user: dana });
});

test.each([SocketEvents.TRIP_FINISHED, SocketEvents.TRIP_CANCELLED])(
  "%s: the driver gets no notice of their own trip, which then ends",
  (event) => {
    inGroupWith(tripDrivenBy("T1", "dana"));
    handlers[event]({ tripId: "T1", message: "Over" });
    expect(toast).not.toHaveBeenCalled();
    expect(useGroupStore.getState().group?.activeTrip).toBeNull();
  },
);

// Stopping driving or leaving cancels the trip, and the response may come
// before the event
test("the driver gets no notice of the trip they cancelled by stopping", async () => {
  inGroupWith(tripDrivenBy("T1", "dana"));
  vi.mocked(groupApi.unbecomeDriver).mockResolvedValue({
    ...useGroupStore.getState().group!,
    driver: null,
    activeTrip: null,
  });
  await useGroupStore.getState().unbecomeDriver();
  handlers[SocketEvents.TRIP_CANCELLED]({ tripId: "T1", message: "x" });
  expect(toast).not.toHaveBeenCalled();
});

test("the driver gets no notice of the trip they cancelled by leaving", async () => {
  inGroupWith(tripDrivenBy("T1", "dana"));
  await useGroupStore.getState().leaveGroup();
  handlers[SocketEvents.TRIP_CANCELLED]({ tripId: "T1", message: "x" });
  expect(toast).not.toHaveBeenCalled();
});

test("a rider who leaves still hears of the cancel", async () => {
  inGroupWith(tripDrivenBy("T1", "ben"));
  await useGroupStore.getState().leaveGroup();
  handlers[SocketEvents.TRIP_CANCELLED]({ tripId: "T1", message: "x" });
  expect(toast).toHaveBeenCalledOnce();
});

test("a failed stop leaves later notices alone", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  inGroupWith(tripDrivenBy("T1", "dana"));
  vi.mocked(groupApi.unbecomeDriver).mockRejectedValue(new Error("down"));
  await useGroupStore.getState().unbecomeDriver();
  inGroupWith(null);
  handlers[SocketEvents.TRIP_CANCELLED]({ tripId: "T1", message: "x" });
  expect(toast).toHaveBeenCalledOnce();
});

test("only the user whose leaving deleted the group is not told", () => {
  inGroupWith(null);
  handlers[SocketEvents.GROUP_DELETED]({ userId: "dana", message: "x" });
  expect(useGroupStore.getState().group).toBeUndefined();
  expect(toast).not.toHaveBeenCalled();

  for (const userId of ["ben", undefined]) {
    inGroupWith(null);
    handlers[SocketEvents.GROUP_DELETED]({ userId, message: "x" });
    expect(useGroupStore.getState().group).toBeUndefined();
  }
  expect(toast).toHaveBeenCalledTimes(2);
  expect(toast).toHaveBeenCalledWith("Group has been deleted");

  // Nor anybody whose group is already gone
  handlers[SocketEvents.GROUP_DELETED]({ userId: "ben", message: "x" });
  expect(toast).toHaveBeenCalledTimes(2);
});

test("a trip's progress reaches the group", () => {
  inGroupWith(tripDrivenBy("T1", "dana"));
  const trip = { ...tripDrivenBy("T1", "dana"), doneStops: 1, revision: 2 };
  handlers[SocketEvents.TRIP_UPDATED]({ trip });
  expect(useGroupStore.getState().group?.activeTrip).toEqual(trip);

  // Nor one older than the trip shown
  handlers[SocketEvents.TRIP_UPDATED]({ trip: { ...trip, revision: 1 } });
  expect(useGroupStore.getState().group?.activeTrip).toEqual(trip);

  // Not once it has ended: the update may arrive after the end
  inGroupWith(null);
  handlers[SocketEvents.TRIP_UPDATED]({ trip });
  expect(useGroupStore.getState().group?.activeTrip).toBeNull();
});

test("a rider who drives another trip now still hears of this one", () => {
  // Left the group mid-trip and drives in another one since
  inGroupWith(tripDrivenBy("T2", "dana"));
  handlers[SocketEvents.TRIP_FINISHED]({
    tripId: "T1",
    message: "Over",
    onTrip: true,
  });
  expect(toast).toHaveBeenCalledOnce();
  expect(useGroupStore.getState().group?.activeTrip?.id).toBe("T2");
});

// A link to the trip is a toast drawn by a function
test.each([
  ["on the trip gets a link to it", true, expect.any(Function)],
  ["not on it gets a plain notice", false, "The trip is over."],
])("a member %s when it is finished", (_, onTrip, notice) => {
  useUserStore.setState({ user: { ...dana, id: "eve" } });
  inGroupWith(tripDrivenBy("T1", "dana"));
  handlers[SocketEvents.TRIP_FINISHED]({
    tripId: "T1",
    message: "The trip is over.",
    onTrip,
  });
  expect(toast).toHaveBeenCalledOnce();
  expect(vi.mocked(toast).mock.calls[0][0]).toEqual(notice);
  expect(useGroupStore.getState().group?.activeTrip).toBeNull();
});

test("share changes apply live and notify the other side only", () => {
  const update = (status: "marked_paid" | "confirmed") => ({
    tripId: "T",
    finishedAt: "2026-11-30T12:00:00Z",
    share: {
      ...tripDrivenBy("T", "ben").participants[0],
      isDriver: false,
      name: "Ben",
      share: { amountCents: 185, status },
    },
  });
  // Dana drives: Ben's mark reaches her, her own confirmation does not
  handlers[SocketEvents.SHARE_UPDATED](update("marked_paid"));
  expect(applyShare).toHaveBeenCalledWith("T", update("marked_paid").share);
  expect(toast).toHaveBeenCalledOnce();
  handlers[SocketEvents.SHARE_UPDATED](update("confirmed"));
  expect(applyShare).toHaveBeenCalledTimes(2);
  expect(toast).toHaveBeenCalledOnce();

  // Ben hears of the confirmation, not of his own mark
  useUserStore.setState({ user: { ...dana, id: "ben" } });
  handlers[SocketEvents.SHARE_UPDATED](update("marked_paid"));
  expect(toast).toHaveBeenCalledOnce();
  handlers[SocketEvents.SHARE_UPDATED](update("confirmed"));
  expect(toast).toHaveBeenCalledTimes(2);
});

// Signing out on another device made the server forget the position
describe("asked to send the position again", () => {
  const here = { latitude: 43.66, longitude: -79.39 };

  test("a page in a group sends its own", () => {
    useUserStore.setState({ user: { ...dana, location: here } });
    inGroupWith(null);
    handlers[SocketEvents.RESEND_LOCATION](undefined);
    expect(userApi.updateLocation).toHaveBeenCalledExactlyOnceWith(here);
  });

  test.each([
    ["outside a group", { location: here }, false],
    [
      "for a demo",
      { location: here, demoExpiresAt: "2026-12-03T00:00:00Z" },
      true,
    ],
    ["with no position", { location: null }, true],
  ])("nothing is sent %s", (_, extra, grouped) => {
    useUserStore.setState({ user: { ...dana, ...extra } });
    if (grouped) inGroupWith(null);
    else useGroupStore.setState({ group: undefined });
    handlers[SocketEvents.RESEND_LOCATION](undefined);
    expect(userApi.updateLocation).not.toHaveBeenCalled();
  });
});

describe("a member update", () => {
  const here = { latitude: 43.66, longitude: -79.39 };
  const me = { ...dana, email: "dana@example.com", location: here };

  test.each([true, false])(
    "of this user's profile reaches the account (in a group: %s)",
    (grouped) => {
      useUserStore.setState({ user: me });
      if (grouped) inGroupWith(null);
      else useGroupStore.setState({ group: undefined });
      handlers[SocketEvents.MEMBER_UPDATED]({
        user: {
          id: "dana",
          name: "Dana 2",
          avatar: "/uploads/avatars/x.png",
          isSupporter: true,
        },
      });
      expect(useUserStore.getState().user).toEqual({
        ...me,
        name: "Dana 2",
        avatar: "/uploads/avatars/x.png",
        isSupporter: true,
      });
    },
  );

  test("of this user's position leaves the page's own", () => {
    useUserStore.setState({ user: me });
    handlers[SocketEvents.MEMBER_UPDATED]({
      user: { id: "dana", location: null },
    });
    expect(useUserStore.getState().user).toBe(me);
  });

  test("of another member leaves the account alone", () => {
    useUserStore.setState({ user: me });
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: dana,
        driver: null,
        members: [dana, { ...dana, id: "ben", name: "Ben" }],
        route: null,
      },
    });
    handlers[SocketEvents.MEMBER_UPDATED]({ user: { id: "ben", name: "B" } });
    expect(useUserStore.getState().user).toBe(me);
    expect(useGroupStore.getState().group?.members[1].name).toBe("B");
  });
});

// A read of the group in flight when a group event arrives is older than it
test.each([
  [SocketEvents.NEW_MEMBER, { user: { ...dana, id: "ben" } }, 2],
  [SocketEvents.DRIVER_HEADING_UPDATED, { userId: "dana", heading: 1 }, 1],
])(
  "%s during a resync reads the group %i time(s)",
  async (event, payload, n) => {
    inGroupWith(null);
    const group = useGroupStore.getState().group;
    vi.mocked(groupApi.getUserGroup).mockImplementation(async () => {
      if (vi.mocked(groupApi.getUserGroup).mock.calls.length === 1) {
        handlers[event](payload);
      }
      return group;
    });
    handlers.connect(undefined);
    await vi.waitFor(() =>
      expect(groupApi.getUserGroup).toHaveBeenCalledTimes(n),
    );
    await new Promise((resolve) => setTimeout(resolve));
    expect(groupApi.getUserGroup).toHaveBeenCalledTimes(n);
  },
);

test("a (re)connect re-reads the group and any loaded trips", async () => {
  inGroupWith(null);
  vi.mocked(groupApi.getUserGroup).mockResolvedValue(
    useGroupStore.getState().group,
  );
  handlers.connect(undefined);
  expect(groupApi.getUserGroup).toHaveBeenCalledOnce();
  expect(resyncTrips).toHaveBeenCalledOnce();
});

describe("a group created or joined in another tab", () => {
  test("is read when this tab has no group", async () => {
    inGroupWith(null);
    const group = useGroupStore.getState().group;
    useGroupStore.setState({ group: undefined });
    vi.mocked(groupApi.getUserGroup).mockResolvedValue(group);
    handlers[SocketEvents.GROUP_JOINED]({ groupId: "G" });
    await vi.waitFor(() =>
      expect(useGroupStore.getState().group).toEqual(group),
    );
  });

  test("is not lost to the page's first read, still in flight", async () => {
    inGroupWith(null);
    const group = useGroupStore.getState().group;
    useGroupStore.setState({ group: undefined });
    // The first read predates the group and answers last
    let stale = () => {};
    vi.mocked(groupApi.getUserGroup)
      .mockImplementationOnce(
        () => new Promise((resolve) => (stale = () => resolve(undefined))),
      )
      .mockResolvedValue(group);
    const loading = getUserGroup();
    handlers[SocketEvents.GROUP_JOINED]({ groupId: "G" });
    await vi.waitFor(() =>
      expect(useGroupStore.getState().group).toEqual(group),
    );
    stale();
    await loading;
    expect(useGroupStore.getState().group).toEqual(group);
  });

  test("is not read again when this tab has it", () => {
    inGroupWith(null);
    handlers[SocketEvents.GROUP_JOINED]({ groupId: "G" });
    expect(groupApi.getUserGroup).not.toHaveBeenCalled();
  });
});

describe("the owner's controls", () => {
  const bob: User = { id: "bob", name: "Bob", color: "#000000" };
  const inGroupOfTwo = () =>
    useGroupStore.setState({
      group: {
        id: "G",
        joinCode: "JOIN-CODE",
        owner: dana,
        driver: null,
        members: [dana, bob],
        route: null,
      },
    });

  test("a removed member is told who removed them and leaves the group", () => {
    useUserStore.setState({ user: bob });
    inGroupOfTwo();
    handlers[SocketEvents.MEMBER_LEFT]({
      userId: "bob",
      username: "Bob",
      removed: true,
    });
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      "You were removed from Dana's group",
    );
    expect(useGroupStore.getState().group).toBeUndefined();
  });

  test("the others hear that a member was removed, not that they left", () => {
    inGroupOfTwo();
    handlers[SocketEvents.MEMBER_LEFT]({
      userId: "bob",
      username: "Bob",
      removed: true,
    });
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      "Bob was removed from the group.",
    );
    expect(useGroupStore.getState().group?.members).toEqual([dana]);
  });

  test("a new code reaches every member", () => {
    inGroupOfTwo();
    handlers[SocketEvents.JOIN_CODE_CHANGED]({ joinCode: "NEWC-ODE2" });
    expect(useGroupStore.getState().group?.joinCode).toBe("NEWC-ODE2");
  });
});
