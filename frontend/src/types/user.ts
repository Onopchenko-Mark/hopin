import { Coordinates, Locatable, Place } from "./location";
import { Route } from "./route";
import { ActiveTrip } from "./trip";

// Other group members come without email and account timestamps
export type User = Locatable & {
  email?: string;
  avatar?: string;
  location?: Coordinates | null;
  destination?: Place | null; // Where the user is going (if known)
  joinedGroupAt?: string;
  // Has donated; shows a crown and unlocks nothing
  isSupporter?: boolean;
  // Only for the signed-in user: set on a demo account, which is deleted then
  demoExpiresAt?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
};

// What an owner leaving other members behind chooses
export type LeaveChoice =
  | { action: "delete" }
  | { action: "transfer"; newOwnerId: string };

export type Group = {
  id: string;
  // What people join with; the owner can replace it, the id stays
  joinCode: string;
  owner: User | null;
  driver: User | null;
  members: User[];
  createdAt?: Date;
  updatedAt?: Date;
  route: Route | null;
  // The trip in progress; every group payload has it
  activeTrip?: ActiveTrip | null;
};
