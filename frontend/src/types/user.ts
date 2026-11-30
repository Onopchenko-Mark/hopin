import { Coordinates, Locatable, Place } from "./location";
import { Route } from "./route";

// Other group members come without email and account timestamps
export type User = Locatable & {
  email?: string;
  avatar?: string;
  location?: Coordinates;
  destination?: Place | null; // Where the user is going (if known)
  joinedGroupAt?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

// What an owner leaving other members behind chooses
export type LeaveChoice =
  | { action: "delete" }
  | { action: "transfer"; newOwnerId: string };

export type Group = {
  id: string;
  owner: User | null;
  driver: User | null;
  members: User[];
  // How many members the group may have, and whether the owner could raise
  // that by subscribing
  capacity: number;
  canUpgrade: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  route: Route | null;
};

// What the owner's subscription decides about their group
export type GroupLimits = Pick<Group, "capacity" | "canUpgrade">;
