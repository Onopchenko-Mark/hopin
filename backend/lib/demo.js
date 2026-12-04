import { createHmac, randomUUID } from "node:crypto";
import { prisma } from "./prisma.js";
import redisClient from "./redis.js";
import { logger } from "./logger.js";
import { deleteAccount } from "./accounts.js";
import { newGroupCode } from "./groups.js";
import { snapshotRoute } from "./trips.js";
import { splitFare } from "./fare.js";
import { releaseLock } from "../middleware/lock.js";
import ROUTE from "./demo-route.json" with { type: "json" };

// A demo is a visitor account without a password that drives a ready-made
// group of simulated riders, who never move or act. The visitor, the riders
// and everything they make are deleted once DEMO_LIFETIME_MS is over.
export const DEMO_LIFETIME_MS = 24 * 60 * 60 * 1000;
// Visitors whose demo is still running
export const MAX_LIVE_DEMOS = 200;
// Of those, started by one client (see clientKey), so that a few cannot keep
// the demo full for everyone
export const MAX_DEMOS_PER_CLIENT = 3;

// The Redis set of the visitors a client started. Keyed by a keyed hash, so
// the address is not kept in the clear for as long as a demo runs.
const clientDemosKey = (client) =>
  `demo-live:${createHmac("sha256", process.env.JWT_SECRET)
    .update(client)
    .digest("hex")
    .slice(0, 32)}`;

const at = (latitude, longitude) => ({ latitude, longitude });

// Where the visitor is whenever they are in a group, as a demo never sends a
// position of its own
export const DEMO_START = at(43.6555, -79.4598);

// Where everyone is and goes, west to east across Toronto. The route visits
// them in this order: the visitor's start, each rider's pickup, each rider's
// drop-off and the visitor's own. demo-route.json is the Mapbox Directions
// answer for these points, so starting a demo makes no Mapbox request.
const VISITOR = {
  name: "Visitor",
  color: "hsl(24, 90%, 50%)",
  location: DEMO_START,
  destination: {
    name: "Distillery District",
    address: "55 Mill St, Toronto, ON M5A 3C4",
    location: at(43.6503, -79.3596),
  },
};
const RIDERS = [
  {
    name: "Maya Chen",
    color: "hsl(210, 80%, 50%)",
    location: at(43.6508, -79.4502),
    destination: {
      name: "University of Toronto",
      address: "27 King's College Cir, Toronto, ON M5S 1A1",
      location: at(43.6611, -79.3957),
    },
  },
  {
    name: "Sam Okafor",
    color: "hsl(140, 70%, 40%)",
    location: at(43.6496, -79.4205),
    destination: {
      name: "Union Station",
      address: "65 Front St W, Toronto, ON M5J 1E6",
      location: at(43.6453, -79.3806),
    },
  },
  {
    name: "Priya Patel",
    color: "hsl(280, 70%, 55%)",
    location: at(43.6648, -79.4183),
    destination: {
      name: "St. Lawrence Market",
      address: "93 Front St E, Toronto, ON M5E 1C3",
      location: at(43.6487, -79.3716),
    },
  },
];

// The finished trip every demo starts with: yesterday's drive on the route
const PAST_TRIP = {
  gasPrice: 1.459,
  fuelEfficiency: 8.4,
  extras: [{ label: "Parking", amountCents: 800 }],
};

// The group's route as the driver's client stores it, for these accounts
function demoRoute(visitor, riders) {
  const stop = (id, name, color, location) => ({ id, name, color, location });
  return {
    ...ROUTE,
    checkpoints: [
      ...riders.map((r) => stop(`${r.id}:pickup`, r.name, r.color, r.location)),
      ...[...riders, visitor].map((u) =>
        stop(
          `${u.id}:dropoff`,
          u.destination.name,
          u.color,
          u.destination.location,
        ),
      ),
    ],
  };
}

// Toronto's wall clock at a moment, as numbers
const torontoClock = (at) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Toronto",
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    })
      .formatToParts(at)
      .map((p) => [p.type, Number(p.value)]),
  );

// 5:30 pm the day before in Toronto, where the riders are, so that the past
// trip has a plausible time whenever the demo starts
export function yesterdayEvening(now) {
  const today = torontoClock(now);
  const guess = Date.UTC(today.year, today.month - 1, today.day - 1, 17, 30);
  // Toronto's offset from UTC at that time
  const wall = torontoClock(guess);
  const offset =
    Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) -
    guess;
  return new Date(guess - offset);
}

// Creates a demo: the visitor, owner and driver of a group with the riders,
// its route, and a finished trip whose split one rider has marked paid.
// Returns { visitor }, { refused: "full" } while MAX_LIVE_DEMOS demos are
// running, or { refused: "client", retryAt } while the client has
// MAX_DEMOS_PER_CLIENT running (retryAt: when the first of them ends).
export async function createDemo(client) {
  const key = clientDemosKey(client);
  return prisma.$transaction(async (tx) => {
    // One at a time, so that demos started together cannot pass the caps
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('demo'))`;
    const now = Date.now();
    const liveVisitor = {
      demoExpiresAt: { gt: new Date(now) },
      demoVisitorId: null,
    };
    const live = await tx.user.count({ where: liveVisitor });
    if (live >= MAX_LIVE_DEMOS) return { refused: "full" };

    // Demos signed out of or over no longer count, and leave the set
    const ids = await redisClient.sMembers(key);
    const mine = await tx.user.findMany({
      where: { id: { in: ids }, ...liveVisitor },
      select: { id: true, demoExpiresAt: true },
    });
    const ended = ids.filter((id) => !mine.some((m) => m.id === id));
    if (ended.length > 0) await redisClient.sRem(key, ended);
    if (mine.length >= MAX_DEMOS_PER_CLIENT) {
      const retryAt = Math.min(...mine.map((m) => m.demoExpiresAt.getTime()));
      return { refused: "client", retryAt };
    }

    const demoExpiresAt = new Date(now + DEMO_LIFETIME_MS);
    const groupId = randomUUID();
    await tx.group.create({ data: { id: groupId, joinCode: newGroupCode() } });

    // Members are ordered by when they joined: the visitor first
    const minute = 60 * 1000;
    const createUser = (data, i, demoVisitorId = null) => {
      const id = randomUUID();
      const { destination, ...rest } = data;
      return tx.user.create({
        data: {
          ...rest,
          id,
          email: `demo-${id}@demo.invalid`,
          demoExpiresAt,
          demoVisitorId,
          group: { connect: { id: groupId } },
          joinedGroupAt: new Date(now - (30 - i) * minute),
          destination: { create: destination },
        },
        include: { destination: true },
      });
    };
    const visitor = await createUser(
      { ...VISITOR, fuelEfficiency: PAST_TRIP.fuelEfficiency },
      0,
    );
    const riders = [];
    for (const [i, rider] of RIDERS.entries()) {
      riders.push(await createUser(rider, i + 1, visitor.id));
    }

    const route = demoRoute(visitor, riders);
    await tx.group.update({
      where: { id: groupId },
      data: { ownerId: visitor.id, driverId: visitor.id, route },
    });

    const { participants, ...snapshot } = snapshotRoute(route, visitor.id, [
      visitor.id,
      ...riders.map((r) => r.id),
    ]);
    const people = participants.create;
    const split = splitFare({
      ...snapshot,
      driverId: people.find((p) => p.isDriver).id,
      riderIds: people.filter((p) => !p.isDriver).map((p) => p.id),
      ...PAST_TRIP,
    });
    const startedAt = yesterdayEvening(now);
    await tx.trip.create({
      data: {
        ...snapshot,
        ...PAST_TRIP,
        groupId,
        driverId: visitor.id,
        status: "finished",
        startedAt,
        finishedAt: new Date(startedAt.getTime() + ROUTE.duration * 1000),
        legs: split.legs,
        computedTotalCents: split.computedTotalCents,
        totalCents: split.totalCents,
        participants: {
          create: people.map((p) => ({
            ...p,
            shareCents: split.shares[p.id] ?? null,
            shareStatus: split.shares[p.id]
              ? p.userId === riders[0].id
                ? "marked_paid"
                : "unpaid"
              : null,
          })),
        },
      },
    });
    // Expires with the client's newest demo
    await redisClient.sAdd(key, visitor.id);
    await redisClient.pExpire(key, DEMO_LIFETIME_MS);
    return { visitor };
  });
}

// Deletes the trips nobody else was on (a deleted account is nobody), then
// the accounts the way account deletion does, the demo's own group (the one
// its riders are in) with everybody taken out of it. Any other group a demo
// account came to own passes on as with any account. Trips go first so that
// a sweep cut short leaves none behind that no account leads to any more.
async function deleteDemoUsers(ids) {
  // Read up front: deleting the riders first would empty the group of them
  const riders = await prisma.user.findMany({
    where: {
      id: { in: ids },
      demoVisitorId: { not: null },
      groupId: { not: null },
    },
    select: { groupId: true },
  });
  const dissolveGroups = new Set(riders.map((r) => r.groupId));
  await prisma.trip.deleteMany({
    where: {
      participants: {
        some: { userId: { in: ids } },
        none: { userId: { notIn: ids } },
      },
    },
  });
  for (const id of ids) await deleteAccount(id, { dissolveGroups });
}

// Ends a visitor's demo right away (signing out, deleting the account).
// False if the visitor does not exist. The demo is marked as ended first, so
// if the deletion is cut short its token is refused and the next sweep
// deletes what is left.
export async function endDemo(visitorId) {
  await prisma.user.updateMany({
    where: {
      OR: [{ id: visitorId }, { demoVisitorId: visitorId }],
      demoExpiresAt: { not: null },
    },
    data: { demoExpiresAt: new Date() },
  });
  const riders = await prisma.user.findMany({
    where: { demoVisitorId: visitorId },
    select: { id: true },
  });
  const exists = await prisma.user.count({ where: { id: visitorId } });
  await deleteDemoUsers([visitorId, ...riders.map((r) => r.id)]);
  return exists > 0;
}

const SWEEP_LOCK = "demo-sweep-lock";
const SWEEP_LOCK_MS = 5 * 60 * 1000;
export const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

// Deletes every demo whose time is up. A Redis lock keeps two processes from
// sweeping at once. Returns how many accounts it deleted, or null if another
// sweep was running.
export async function sweepDemos() {
  const token = randomUUID();
  const locked = await redisClient.set(SWEEP_LOCK, token, {
    NX: true,
    PX: SWEEP_LOCK_MS,
  });
  if (!locked) return null;
  try {
    const expired = await prisma.user.findMany({
      where: { demoExpiresAt: { lte: new Date() } },
      select: { id: true },
    });
    await deleteDemoUsers(expired.map((u) => u.id));
    if (expired.length > 0) {
      logger.info({ accounts: expired.length }, "Expired demos deleted");
    }
    return expired.length;
  } finally {
    await releaseLock(SWEEP_LOCK, token);
  }
}

// Sweeps now and then every SWEEP_INTERVAL_MS
export function startDemoSweeper() {
  const sweep = () =>
    sweepDemos().catch((err) => logger.error({ err }, "Demo sweep failed"));
  sweep();
  return setInterval(sweep, SWEEP_INTERVAL_MS).unref();
}
