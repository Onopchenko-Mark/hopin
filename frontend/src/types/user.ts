import { Coordinates, Locatable, Place } from "./location";
import { Route } from "./route";

// Sample User Type (update when API is available)
// Other group members come without email and account timestamps
export type User = Locatable & {
  email?: string;
  avatar?: string;
  location?: Coordinates;
  destination?: Place | null; // Where the user is going (if known)
  subscriptionStatus?: string;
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
  createdAt?: Date;
  updatedAt?: Date;
  route: Route | null;
};
