import { create } from "zustand";
import { Group, LeaveChoice, User } from "@/types/user";
import { groupApi } from "@/lib/apis/groupAPI";
import toast from "react-hot-toast";
import { Locatable } from "@/types/location";
import { Route } from "@/types/route";
import { ActiveTrip, Participant } from "@/types/trip";
import { fetchRoute, hasLocation, routable } from "@/lib/apis/directionsAPI";
import { routeStops, stopLocation } from "@/lib/routeStops";
import { clearRoute } from "./MapStore";
import { confirmDialog, Question } from "@/lib/confirm";

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

// The trip in progress when this user last stopped driving or left. Their
// response drops it from the group, maybe before the event that ends it.
let endingTrip: ActiveTrip | null = null;
export const lastEndingTrip = () => endingTrip;

interface GroupState {
  group?: Group;
  loadingGroup: boolean;
  // Indicates if the group's route is up-to-date
  // This is to signal to the driver that they can update the route
  // in case a new member joins or leaves
  isRouteUpToDate: boolean;
  setGroupRoute: (route: Route | null) => void;
  // Last heading heard from a driver, in degrees clockwise from north. It
  // only applies while that user is still the driver.
  driverHeading: { userId: string; heading: number } | null;
  setGroup: (group: Group | undefined) => void;
  // A leave or driver change in flight; the buttons for them wait for it
  pendingAction: "leave" | "becomeDriver" | "unbecomeDriver" | null;
  createGroup: () => Promise<string | undefined>;
  joinGroup: (groupId: string) => Promise<string | undefined>;
  // Whether the user left
  leaveGroup: (choice?: LeaveChoice) => Promise<boolean>;
  getGroup: (groupId: string) => Promise<void>;
  becomeDriver: () => Promise<boolean>;
  unbecomeDriver: () => Promise<void>;
  // Owner only. Whether it worked; a failure is shown here.
  removeMember: (userId: string) => Promise<boolean>;
  newJoinCode: () => Promise<boolean>;
}

export const useGroupStore = create<GroupState>()((set, get) => ({
  group: undefined,
  isRouteUpToDate: true,
  loadingGroup: true,
  driverHeading: null,
  pendingAction: null,
  setGroup: (group) => {
    set({
      group,
      isRouteUpToDate: true, // Reset route status when group is set
      loadingGroup: false,
    });
  },
  setGroupRoute: (route) => {
    set((state) => {
      if (!state.group) return state;
      return {
        group: {
          ...state.group,
          route,
        },
        // A route cleared because a member left still needs a new one
        isRouteUpToDate: route ? true : state.isRouteUpToDate,
      };
    });
  },
  createGroup: async () => {
    try {
      const newGroup = await groupApi.createGroup();
      if (!newGroup) {
        throw new Error("Failed to create group");
      }
      const { setGroup } = get();
      setGroup(newGroup);
      return newGroup.id;
    } catch (error: unknown) {
      console.error("Failed to create group:", error);
      toast.error(errorMessage(error, "Failed to create group."));
      // Perhaps this tab missed that the user is in a group already
      void resyncGroup();
    }
  },

  joinGroup: async (groupId: string) => {
    try {
      const joinedGroup = await groupApi.joinGroup(groupId);
      if (!joinedGroup) {
        throw new Error("Failed to join group");
      }
      const { setGroup } = get();
      setGroup(joinedGroup);
      return joinedGroup.id;
    } catch (error: unknown) {
      console.error("Failed to join group:", error);
      toast.error(errorMessage(error, "Failed to join group."));
      // Perhaps this tab missed that the user is in a group already
      void resyncGroup();
    }
  },

  leaveGroup: async (choice) => {
    const { group, pendingAction } = get();
    if (!group || pendingAction) return false;

    set({ pendingAction: "leave" });
    endingTrip = group.activeTrip ?? null;
    try {
      await groupApi.leaveGroup(group.id, choice);
      set({ group: undefined });
      return true;
    } catch (error: unknown) {
      endingTrip = null;
      console.error("Failed to leave group:", error);
      toast.error(
        errorMessage(error, "Failed to leave group. Please try again."),
      );
      // The members may have changed meanwhile, e.g. somebody joined
      await resyncGroup();
      return false;
    } finally {
      set({ pendingAction: null });
    }
  },

  getGroup: async (groupId: string) => {
    try {
      const fetchedGroup = await groupApi.getGroup(groupId);
      const { setGroup } = get();
      setGroup(fetchedGroup);
    } catch (error: unknown) {
      console.error("Failed to fetch group:", error);
      toast.error("Failed to fetch group. Please try again.");
    }
  },

  becomeDriver: async (): Promise<boolean> => {
    const { group, pendingAction } = get();
    if (!group || pendingAction) return false;

    set({ pendingAction: "becomeDriver" });
    try {
      const updated = await groupApi.becomeDriver(group.id);
      if (!updated?.driver) throw new Error("Failed to become driver");
      const { setGroup } = get();
      clearRoute("user");
      setGroup(updated);
      // The driver starts where they are
      const { driver, members } = updated;
      await createGroupRoute([
        driver,
        ...routeStops(members, driver.id).map(stopLocation),
      ]);
      return true;
    } catch (error: unknown) {
      console.error("Failed to become driver:", error);
      toast.error(errorMessage(error, "Failed to become driver."));
      // Somebody else may have become the driver first
      await resyncGroup();
      return false;
    } finally {
      set({ pendingAction: null });
    }
  },

  unbecomeDriver: async () => {
    const { group, pendingAction } = get();
    if (!group || pendingAction) return;

    set({ pendingAction: "unbecomeDriver" });
    endingTrip = group.activeTrip ?? null;
    try {
      // The server clears the route along with the driver
      const updated = await groupApi.unbecomeDriver(group.id);
      const { setGroup } = get();
      setGroup(updated);
      clearRoute("group");
    } catch (error: unknown) {
      endingTrip = null;
      console.error("Failed to unbecome driver:", error);
      toast.error(
        errorMessage(error, "Failed to stop driving. Please try again."),
      );
      // Somebody else may have changed the driver or the group meanwhile
      await resyncGroup();
    } finally {
      set({ pendingAction: null });
    }
  },

  // As when they leave, which the socket event says too
  removeMember: async (userId) => {
    const { group } = get();
    if (!group) return false;
    try {
      await groupApi.removeMember(group.id, userId);
      removeGroupMember(userId);
      return true;
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Failed to remove the member."));
      // They may have left already
      await resyncGroup();
      return false;
    }
  },

  newJoinCode: async () => {
    const { group } = get();
    if (!group) return false;
    try {
      const updated = await groupApi.newJoinCode(group.id);
      setJoinCode(updated!.joinCode);
      return true;
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Failed to make a new code."));
      return false;
    }
  },
}));

export const setJoinCode = (joinCode: string) => {
  useGroupStore.setState((state) =>
    state.group ? { group: { ...state.group, joinCode } } : state,
  );
};

export const addGroupMember = (user: User) => {
  useGroupStore.setState((state) => {
    if (!state.group) return state;
    const existingMember = state.group.members.find((m) => m.id === user.id);
    if (existingMember) {
      return state; // User already a member, no need to add again
    }
    return {
      group: {
        ...state.group,
        members: [...state.group.members, user],
      },
      isRouteUpToDate: false, // New member means route needs to be updated
    };
  });
};

// A member update carries only the fields that changed
export type MemberUpdate = Pick<User, "id"> & Partial<User>;

export const updateGroupMember = (user: MemberUpdate) => {
  useGroupStore.setState((state) => {
    if (!state.group) return state;
    // The driver is also a member, so both copies are kept current
    const { members, driver, activeTrip } = state.group;
    const merge = (m: User) => (m.id === user.id ? { ...m, ...user } : m);
    // So is the trip's copy of a rider or driver on it, which shows their
    // name, photo and color
    const shown: Partial<Participant> = {
      ...("name" in user && { name: user.name }),
      ...("avatar" in user && { avatar: user.avatar ?? null }),
      ...("color" in user && { color: user.color ?? null }),
    };
    const patch = (p: Participant) =>
      p.userId === user.id ? { ...p, ...shown } : p;
    const old = members.find((m) => m.id === user.id);
    // A new or cleared destination means the route needs updating
    const newDestination =
      !!old &&
      "destination" in user &&
      old.destination?.id !== user.destination?.id;
    return {
      group: {
        ...state.group,
        members: members.map(merge),
        driver: driver && merge(driver),
        ...(Object.keys(shown).length > 0 &&
          activeTrip?.participants.some((p) => p.userId === user.id) && {
            activeTrip: {
              ...activeTrip,
              participants: activeTrip.participants.map(patch),
            },
          }),
      },
      ...(newDestination && { isRouteUpToDate: false }),
    };
  });
};

export const removeGroupMember = (userId: string) => {
  useGroupStore.setState((state) => {
    if (!state.group) return state;
    const members = state.group.members.filter((m) => m.id !== userId);
    // A driver who leaves takes the route with them; the map clears it
    const wasDriver = userId === state.group.driver?.id;
    return {
      group: {
        ...state.group,
        members,
        ...(wasDriver && { driver: null, route: null }),
      },
      isRouteUpToDate: false, // Member removed means route needs to be updated
    };
  });
};

export const setGroupOwner = (owner: User) => {
  useGroupStore.setState((state) =>
    state.group ? { group: { ...state.group, owner } } : state,
  );
};

// Bumped by every socket event that changes the group, so a read of the
// group that was in flight when one arrived is known to be older than it
let groupEvents = 0;
export const noteGroupEvent = () => {
  groupEvents++;
};

// Reads the group again while events arrived during the read (up to a cap):
// the next read starts after them, so it includes their changes
const MAX_READS = 3;
const readGroup = async () => {
  for (let read = 1; ; read++) {
    const seen = groupEvents;
    const group = await groupApi.getUserGroup();
    if (seen === groupEvents || read === MAX_READS) return group;
  }
};

export const getUserGroup = async () => {
  const { setGroup } = useGroupStore.getState();
  useGroupStore.setState({ loadingGroup: true });
  try {
    const seen = groupEvents;
    const group = await readGroup();
    // An event during the read may have put the route out of date
    if (seen === groupEvents) setGroup(group);
    else useGroupStore.setState({ group });
  } catch (error: unknown) {
    console.error("Failed to fetch user group:", error);
    toast.error("Failed to fetch your group. Please try again.");
  } finally {
    useGroupStore.setState({ loadingGroup: false });
  }
};

// Re-reads the group without the loading state, so the page and map stay
// mounted while a reconnected socket catches up
export const resyncGroup = async () => {
  try {
    const seen = groupEvents;
    const group = await readGroup();
    // Events missed meanwhile are in it; the route panel compares the rest.
    // An event during the read may have put the route out of date.
    useGroupStore.setState({
      group,
      ...(seen === groupEvents && { isRouteUpToDate: true }),
    });
  } catch (error: unknown) {
    console.error("Failed to resync group:", error);
  }
};

// Whether the route was saved; a failure is shown here
export const createGroupRoute = async (
  checkpoints: Locatable[],
): Promise<boolean> => {
  const { group } = useGroupStore.getState();

  if (!group) {
    toast.error("Group not found.");
    return false;
  }

  try {
    const [start] = checkpoints;
    // During a trip the route starts where the driver is. Without that the
    // stops left wait for it, rather than being dropped below.
    if (
      group.activeTrip &&
      checkpoints.some(hasLocation) &&
      !hasLocation(start)
    ) {
      throw new Error(
        "During a trip the route must start where you are. Share your location first.",
      );
    }
    // A driver with nobody located to pick up and nowhere to go has no
    // route yet, which the route panel shows; it is not an error
    const route = routable(checkpoints) ? await fetchRoute(checkpoints) : null;
    // During a trip the route starts where the driver is, and the drive
    // there from the last stop done (or the trip's start) joins its first
    // leg. Read now, after a stop may have been checked off meanwhile.
    const from = useGroupStore.getState().group?.activeTrip?.resumeFrom;
    if (route && from && start.location) {
      const driven = await fetchRoute([{ ...start, location: from }, start]);
      route.drivenMeters = driven.distance;
    }
    // Updates the entire group's route, i.e. syncs with all members. The
    // reply is applied here too: the socket echo is lost while disconnected,
    // and the trip's new order shows at once, not only once its event
    // arrives. A failed request throws, so there is a reply.
    const updated = (await groupApi.updateGroupRoute(group.id, route))!;
    if (!route) clearRoute("group");
    useGroupStore.getState().setGroupRoute(updated.route);
    // Saved, even when that is no route
    useGroupStore.setState({ isRouteUpToDate: true });
    if (updated.activeTrip) updateActiveTrip(updated.activeTrip);
    return true;
  } catch (error: unknown) {
    console.error("Failed to create group route:", error);
    // Update route stays for another try
    useGroupStore.setState({ isRouteUpToDate: false });
    toast.error(
      errorMessage(error, "Failed to create group route. Please try again."),
    );
    return false;
  }
};

// The group's trip in progress started, or ended (cancelled or finished).
// An end is ignored unless it is of the group's current trip.
export const setActiveTrip = (trip: ActiveTrip) => {
  useGroupStore.setState((state) =>
    state.group ? { group: { ...state.group, activeTrip: trip } } : state,
  );
};
// A change to the trip in progress, ignored once it has ended (an update
// may arrive after the end) or if older than the one shown: the driver's own
// responses and the group's events come by separate connections
export const updateActiveTrip = (trip: ActiveTrip) => {
  useGroupStore.setState((state) => {
    const current = state.group?.activeTrip;
    return current?.id === trip.id && trip.revision >= current.revision
      ? { group: { ...state.group!, activeTrip: trip } }
      : state;
  });
};
export const endActiveTrip = (tripId: string) => {
  useGroupStore.setState((state) =>
    state.group?.activeTrip?.id === tripId
      ? { group: { ...state.group, activeTrip: null } }
      : state,
  );
};

// The driver stopping driving or leaving cancels the trip in progress (as
// does the owner deleting the group, which the leave dialog says), so a
// driver on one is asked first, in the words of what they are doing
export const confirmTripCancel = (
  action: Pick<Question, "title" | "confirmText" | "cancelText">,
): true | Promise<boolean> =>
  !useGroupStore.getState().group?.activeTrip ||
  confirmDialog({
    ...action,
    message:
      "This cancels the trip in progress. Nothing will be recorded, and nobody owes anything for it.",
    danger: true,
  });

export const updateDriverHeading = (userId: string, heading: number) => {
  useGroupStore.setState({ driverHeading: { userId, heading } });
};
