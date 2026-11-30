import { prisma } from "./prisma.js";
import { STRIPE_ENABLED } from "./stripe.js";
import { HttpError } from "../utils/httpError.js";

// What a subscription unlocks, decided in one place for REST and sockets.
// The core loop (groups, live locations, destinations, routes, heading) is
// free for everyone. With Stripe on, a subscription lets the groups a user
// owns grow past FREE_GROUP_SIZE members; without Stripe everything is
// unlocked.

// Mapbox's driving profile routes through at most 25 coordinates. Every
// member adds up to two (where they are and where they are going), so 12
// members need at most 24.
export const MAX_ROUTE_COORDINATES = 25;
export const MAX_GROUP_SIZE = Math.floor(MAX_ROUTE_COORDINATES / 2);
const freeSize = Number.parseInt(process.env.FREE_GROUP_SIZE, 10);
export const FREE_GROUP_SIZE =
  freeSize > 0 ? Math.min(freeSize, MAX_GROUP_SIZE) : 4;

// Stripe statuses of a subscription that is paid up
export const PAID_STATUSES = ["active", "trialing"];
// Statuses of one that is over ("inactive" was written by older versions).
// Any other status is still billing and is managed in the portal.
export const ENDED_STATUSES = ["canceled", "incomplete_expired", "inactive"];

export async function isSubscribed(userId, db = prisma) {
  if (!STRIPE_ENABLED) return true;
  if (!userId) return false;
  const subscription = await db.subscription.findUnique({
    where: { userId },
    select: { status: true },
  });
  return PAID_STATUSES.includes(subscription?.status);
}

// How many members a group may have, which its owner's subscription decides,
// and whether subscribing would raise that
export async function groupLimits(ownerId, db = prisma) {
  const subscribed = await isSubscribed(ownerId, db);
  return {
    capacity: subscribed ? MAX_GROUP_SIZE : FREE_GROUP_SIZE,
    canUpgrade: !subscribed && FREE_GROUP_SIZE < MAX_GROUP_SIZE,
  };
}

// Throws unless a group of memberCount owned by ownerId can take one more.
// A free group at its limit is a 402 so the client can explain the upgrade.
export async function assertRoomToJoin(ownerId, memberCount, db = prisma) {
  const { capacity, canUpgrade } = await groupLimits(ownerId, db);
  if (memberCount < capacity) return;
  throw canUpgrade
    ? new HttpError(
        402,
        `This group is full. Free groups hold up to ${FREE_GROUP_SIZE} members; the owner can subscribe to allow up to ${MAX_GROUP_SIZE}.`,
      )
    : new HttpError(409, "This group is full");
}
