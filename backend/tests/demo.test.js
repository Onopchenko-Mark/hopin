import request from "supertest";
import jwt from "jsonwebtoken";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import { splitFare } from "../lib/fare.js";
import {
  DEMO_LIFETIME_MS,
  MAX_DEMOS_PER_CLIENT,
  DEMO_START,
  MAX_LIVE_DEMOS,
  endDemo,
  sweepDemos,
  yesterdayEvening,
} from "../lib/demo.js";
import {
  connectSocket,
  createUser,
  encodePolyline6,
  startServer,
  joinCodeOf,
} from "./helpers.js";

let srv;
const sockets = [];
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => {
  vi.restoreAllMocks();
  sockets.splice(0).forEach((s) => s.close());
});
afterAll(() => srv.close());

const as = (token) =>
  new Proxy(
    {},
    {
      get: (_, method) => (url) =>
        request(srv.server)
          [method](url)
          .set("Authorization", `Bearer ${token}`),
    },
  );

// The tests set TRUST_PROXY=1, so X-Forwarded-For is the client address
let ipCount = 0;
const startDemo = (ip = `198.51.100.${(ipCount += 1)}`) =>
  request(srv.server).post("/api/auth/demo").set("X-Forwarded-For", ip);

// A started demo: the visitor's id and token, and its group
const demo = async () => {
  const res = await startDemo();
  expect(res.status).toBe(201);
  const { body: group } = await as(res.body.accessToken).get(
    "/api/users/me/group",
  );
  return { id: res.body.id, token: res.body.accessToken, group };
};

const connect = async (token) => {
  const socket = await connectSocket(srv, token);
  sockets.push(socket);
  return socket;
};

const expireAllDemos = () =>
  prisma.user.updateMany({
    where: { demoExpiresAt: { not: null } },
    data: { demoExpiresAt: new Date(Date.now() - 1000) },
  });

const TABLES = ["user", "place", "group", "trip", "tripParticipant"];
const countRows = async () =>
  Object.fromEntries(
    await Promise.all(TABLES.map(async (t) => [t, await prisma[t].count()])),
  );

test.each([
  // Late at night, also when UTC is already a day further
  ["2026-12-04T03:00:00Z", "2026-12-02T22:30:00.000Z"],
  // Just after midnight in Toronto
  ["2026-12-03T05:01:00Z", "2026-12-02T22:30:00.000Z"],
  // Summer time, and the day the clocks went forward
  ["2026-07-15T12:00:00Z", "2026-07-14T21:30:00.000Z"],
  ["2026-03-09T04:30:00Z", "2026-03-08T21:30:00.000Z"],
])("a demo started at %s has its past trip at %s", (now, expected) => {
  expect(yesterdayEvening(Date.parse(now)).toISOString()).toBe(expected);
});

describe("starting a demo", () => {
  test("creates the visitor's ready-made group, route and finished trip", async () => {
    const before = Date.now();
    const res = await startDemo();
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      accessToken: expect.any(String),
      demoExpiresAt: expect.any(String),
    });
    const expiresAt = new Date(res.body.demoExpiresAt).getTime();
    expect(expiresAt - before).toBeGreaterThanOrEqual(DEMO_LIFETIME_MS);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(DEMO_LIFETIME_MS);
    // The token lasts as long as the demo, to the second
    const claims = jwt.decode(res.body.accessToken);
    expect(claims).toMatchObject({ id: res.body.id, demo: true });
    expect(Math.abs(claims.exp - expiresAt / 1000)).toBeLessThanOrEqual(1);

    const visitor = as(res.body.accessToken);
    const me = await visitor.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      id: res.body.id,
      name: "Visitor",
      demoExpiresAt: res.body.demoExpiresAt,
    });

    const { body: group } = await visitor.get("/api/users/me/group");
    expect(group.owner.id).toBe(res.body.id);
    expect(group.driver.id).toBe(res.body.id);
    expect(group.members.map((m) => m.name)).toEqual([
      "Visitor",
      "Maya Chen",
      "Sam Okafor",
      "Priya Patel",
    ]);
    for (const m of group.members) {
      expect(m.location).toEqual({
        latitude: expect.any(Number),
        longitude: expect.any(Number),
      });
      expect(m.destination).toMatchObject({ name: expect.any(String) });
    }
    const riders = group.members.slice(1);

    // The route the driver's client would make: from the driver past every
    // pickup and drop-off, the driver's own last
    const { route } = group;
    expect(route.checkpoints.map((c) => c.id)).toEqual([
      ...riders.map((r) => `${r.id}:pickup`),
      ...group.members.slice(1).map((r) => `${r.id}:dropoff`),
      `${res.body.id}:dropoff`,
    ]);
    expect(route.legs).toHaveLength(route.checkpoints.length);
    expect(route.geometry).toMatch(/^[?-~]+$/);
    expect(route.distance).toBeCloseTo(
      route.legs.reduce((a, b) => a + b),
      0,
    );

    // The riders are demo accounts of this visitor, without a password or a
    // deliverable email
    const accounts = await prisma.user.findMany({
      where: { id: { in: riders.map((r) => r.id) } },
      select: {
        email: true,
        password: true,
        demoExpiresAt: true,
        demoVisitorId: true,
      },
    });
    for (const a of accounts) {
      expect(a).toEqual({
        email: expect.stringMatching(/^demo-[\w-]+@demo\.invalid$/),
        password: null,
        demoExpiresAt: new Date(res.body.demoExpiresAt),
        demoVisitorId: res.body.id,
      });
    }

    // Yesterday's trip is finished and split; Maya has marked hers paid
    const trips = await visitor.get("/api/trips");
    expect(trips.body.trips).toHaveLength(1);
    const [trip] = trips.body.trips;
    expect(trip.isDriver).toBe(true);
    // At 5:30 pm Toronto time the day before, and over by now
    const started = new Date(trip.startedAt);
    expect(
      started.toLocaleTimeString("en-CA", {
        timeZone: "America/Toronto",
        hourCycle: "h23",
      }),
    ).toBe("17:30:00");
    const ago = Date.now() - started.getTime();
    expect(ago).toBeGreaterThan(6 * 3600_000);
    expect(ago).toBeLessThan(DEMO_LIFETIME_MS + 18 * 3600_000);
    expect(new Date(trip.finishedAt).getTime()).toBeLessThan(Date.now());
    expect(trip.shares.map((s) => [s.name, s.status])).toEqual([
      ["Maya Chen", "marked_paid"],
      ["Sam Okafor", "unpaid"],
      ["Priya Patel", "unpaid"],
    ]);
    const detail = await visitor.get(`/api/trips/${trip.id}`);
    const { legs, totalCents } = splitFare({
      stops: (await prisma.trip.findUnique({ where: { id: trip.id } })).stops,
      legMeters: route.legs.map(Math.round),
      driverId: detail.body.participants.find((p) => p.isDriver).id,
      riderIds: detail.body.participants
        .filter((p) => !p.isDriver)
        .map((p) => p.id),
      gasPrice: detail.body.gasPrice,
      fuelEfficiency: detail.body.fuelEfficiency,
      extras: detail.body.extras,
    });
    expect(trip.totalCents).toBe(totalCents);
    expect(detail.body.legs.map((l) => l.costCents)).toEqual(
      legs.map((l) => l.costCents),
    );

    // The visitor settles Maya's share and drives the route again
    const maya = trip.shares[0];
    expect(
      (
        await visitor
          .patch(`/api/trips/${trip.id}/shares/${maya.participantId}`)
          .send({ status: "confirmed" })
      ).status,
    ).toBe(200);
    expect((await visitor.post(`/api/groups/${group.id}/trip`)).status).toBe(
      201,
    );
    const finished = await visitor
      .post(`/api/groups/${group.id}/trip/finish`)
      .send({ gasPrice: 1.5, fuelEfficiency: 8 });
    expect(finished.status).toBe(200);
    expect(finished.body.participants.filter((p) => p.share)).toHaveLength(3);
  });

  test("is limited to 5 per IP an hour", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await startDemo("203.0.113.9");
      expect(res.status).toBe(201);
      // Signed out, so the live demo cap does not get in the way
      await as(res.body.accessToken).post("/api/auth/signout");
    }
    const blocked = await startDemo("203.0.113.9");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe(
      "You have started enough demos for now. Try again in an hour.",
    );
    expect(Number(blocked.headers["retry-after"])).toBeLessThanOrEqual(3600);
    expect((await startDemo("203.0.113.10")).status).toBe(201);
    // Only Redis knows the address, for the hour
    const keys = await redisClient.keys("*203.0.113.9*");
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(await redisClient.ttl(key)).toBeLessThanOrEqual(3600);
    }
  });

  test("parallel starts from one IP stay within both limits", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => startDemo("203.0.113.11")),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 201, 201, 429, 429, 429, 429, 429]);
    expect(
      await prisma.user.count({
        where: { demoExpiresAt: { not: null }, demoVisitorId: null },
      }),
    ).toBe(MAX_DEMOS_PER_CLIENT);
  });

  test(`keeps at most ${MAX_DEMOS_PER_CLIENT} demos live per client`, async () => {
    const startAll = async (ip) => {
      const ids = [];
      for (let i = 0; i < MAX_DEMOS_PER_CLIENT; i++) {
        const res = await startDemo(ip);
        expect(res.status).toBe(201);
        ids.push(res.body);
      }
      return ids;
    };
    const [first] = await startAll("203.0.113.12");
    const groups = await prisma.group.count();
    const refused = await startDemo("203.0.113.12");
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe(
      `You already have ${MAX_DEMOS_PER_CLIENT} demos running. Sign out of one, or try again later.`,
    );
    const retryAfter = Number(refused.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(DEMO_LIFETIME_MS / 1000 - 60);
    expect(retryAfter).toBeLessThanOrEqual(DEMO_LIFETIME_MS / 1000);
    expect(await prisma.group.count()).toBe(groups);

    // A demo running out frees a slot, before the sweep
    await prisma.user.update({
      where: { id: first.id },
      data: { demoExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await startDemo("203.0.113.12")).status).toBe(201);

    // So does signing out
    const [other] = await startAll("203.0.113.13");
    await as(other.accessToken).post("/api/auth/signout");
    expect((await startDemo("203.0.113.13")).status).toBe(201);

    // The client is known to Redis only by a hash
    const keys = await redisClient.keys("demo-live:*");
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(key).not.toContain("203.0.113");
  });

  test("an IPv6 /64 is one client", async () => {
    for (const ip of [
      "2001:db8:1:2::a",
      "2001:db8:1:2::b",
      "2001:db8:1:2:ffff::c",
    ]) {
      expect((await startDemo(ip)).status).toBe(201);
    }
    expect((await startDemo("2001:db8:1:2::d")).status).toBe(429);
    expect((await startDemo("2001:db8:1:3::a")).status).toBe(201);
  });

  test("an IPv4-mapped address is its IPv4 client", async () => {
    for (let i = 0; i < MAX_DEMOS_PER_CLIENT; i++) {
      expect((await startDemo("198.51.100.250")).status).toBe(201);
    }
    expect((await startDemo("::ffff:198.51.100.250")).status).toBe(429);
  });

  test(`answers 503 while ${MAX_LIVE_DEMOS} demos are running`, async () => {
    const live = (i, expiresIn) => ({
      email: `demo-${i}@demo.invalid`,
      name: "Visitor",
      color: "hsl(0, 80%, 50%)",
      demoExpiresAt: new Date(Date.now() + expiresIn),
    });
    await prisma.user.createMany({
      data: Array.from({ length: MAX_LIVE_DEMOS }, (_, i) => live(i, 60_000)),
    });
    const full = await startDemo();
    expect(full.status).toBe(503);
    expect(full.body.error).toMatch(/try again later/);
    expect(await prisma.group.count()).toBe(0);

    // Ended demos waiting for the sweep do not count
    await prisma.user.updateMany({
      where: { email: "demo-0@demo.invalid" },
      data: { demoExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await startDemo()).status).toBe(201);
  });
});

describe("an ended demo", () => {
  test("is refused over REST and the socket before the sweep runs", async () => {
    const { id, token } = await demo();
    await connect(token);
    await prisma.user.update({
      where: { id },
      data: { demoExpiresAt: new Date(Date.now() - 1000) },
    });
    expect((await as(token).get("/api/auth/me")).status).toBe(401);
    expect((await as(token).post("/api/auth/validate-token")).status).toBe(401);
    await expect(connectSocket(srv, token)).rejects.toThrow(
      "Authentication error",
    );
  });

  test("an outage while checking a live demo is a 500, not its end", async () => {
    const { token } = await demo();
    vi.spyOn(prisma.user, "count").mockRejectedValueOnce(
      Object.assign(new Error("pool timeout"), { code: "P2024" }),
    );
    expect((await as(token).post("/api/auth/validate-token")).status).toBe(500);
    expect((await as(token).post("/api/auth/validate-token")).status).toBe(200);
  });

  test("is deleted by the sweep with every row and Redis key", async () => {
    // A real account with a group, destination and trip, which must stay
    const real = await createUser();
    const other = await createUser();
    const { body: realGroup } = await as(real.token).post("/api/groups");
    await as(other.token).post(`/api/groups/${realGroup.joinCode}/join`);
    await as(other.token)
      .patch(`/api/users/${other.user.id}/destination`)
      .send({
        name: "Home",
        address: "1 Main St",
        location: { latitude: 43.7, longitude: -79.4 },
      });
    const before = await countRows();

    const { id, token, group } = await demo();
    const memberIds = group.members.map((m) => m.id);
    const socket = await connect(token);
    const closed = new Promise((resolve) => socket.on("disconnect", resolve));
    expect((await countRows()).user).toBe(before.user + 4);

    await expireAllDemos();
    expect(await sweepDemos()).toBe(4);
    await closed;

    expect(await countRows()).toEqual(before);
    expect(memberIds).toContain(id);
    const keys = await redisClient.keys("*");
    const { jti } = jwt.decode(token);
    for (const key of keys) {
      expect(key).not.toContain(jti);
      for (const memberId of memberIds) expect(key).not.toContain(memberId);
    }
    expect(await sweepDemos()).toBe(0);
  });

  // Real accounts join the demo group and are dropped off on a trip the
  // visitor drives. Resolves to that trip's id.
  const rideAlong = async (d, ...reals) => {
    for (const r of reals) {
      expect(
        (await as(r.token).post(`/api/groups/${d.group.joinCode}/join`)).status,
      ).toBe(200);
    }
    const { route } = d.group;
    const extra = reals.map((r) => ({
      ...route.checkpoints.at(-1),
      id: `${r.user.id}:dropoff`,
    }));
    const put = await as(d.token)
      .put(`/api/groups/${d.group.id}/route`)
      .send({
        ...route,
        checkpoints: [...route.checkpoints, ...extra],
        legs: [...route.legs, ...extra.map(() => 1000)],
      });
    expect(put.status).toBe(200);
    const trip = await as(d.token).post(`/api/groups/${d.group.id}/trip`);
    expect(trip.status).toBe(201);
    const finished = await as(d.token)
      .post(`/api/groups/${d.group.id}/trip/finish`)
      .send({ gasPrice: 1.5, fuelEfficiency: 8 });
    expect(finished.status).toBe(200);
    return trip.body.id;
  };

  test("takes a real user who joined the demo group out of it, and leaves them be", async () => {
    const d = await demo();
    const real = await createUser();
    const tripId = await rideAlong(d, real);
    const socket = await connect(real.token);
    const deleted = new Promise((resolve) =>
      socket.on(E.GROUP_DELETED, resolve),
    );

    await expireAllDemos();
    expect(await sweepDemos()).toBe(4);
    await deleted;

    const user = await prisma.user.findUnique({ where: { id: real.user.id } });
    expect(user).toMatchObject({ groupId: null, joinedGroupAt: null });
    expect(await prisma.group.count()).toBe(0);
    expect(await prisma.user.count()).toBe(1);
    expect((await as(real.token).get("/api/auth/me")).status).toBe(200);
    // The trip they were on stays, the demo's own past trip does not
    const { body } = await as(real.token).get("/api/trips");
    expect(body.trips.map((t) => t.id)).toEqual([tripId]);
    expect(await prisma.trip.count()).toBe(1);
  });

  test("deletes a trip whose only other rider has deleted their account", async () => {
    const d = await demo();
    const real = await createUser();
    await rideAlong(d, real);
    expect(
      (await as(real.token).delete(`/api/users/${real.user.id}`)).status,
    ).toBe(204);
    await expireAllDemos();
    await sweepDemos();
    expect(await countRows()).toEqual({
      user: 0,
      place: 0,
      group: 0,
      trip: 0,
      tripParticipant: 0,
    });
  });

  test("two sweeps at once, or a sweep and a sign-out, delete everything once", async () => {
    const a = await demo();
    await demo();
    await expireAllDemos();
    const results = await Promise.all([sweepDemos(), sweepDemos()]);
    expect(results.sort()).toEqual([8, null]);
    expect(await prisma.user.count()).toBe(0);

    const b = await demo();
    await expireAllDemos();
    await Promise.all([endDemo(b.id), sweepDemos(), endDemo(a.id)]);
    expect(await countRows()).toEqual({
      user: 0,
      place: 0,
      group: 0,
      trip: 0,
      tripParticipant: 0,
    });
  });
});

describe("a group a demo visitor came to own", () => {
  // The visitor hands their demo group to one of its riders and leaves it
  const leaveDemoGroup = async (d) => {
    const rider = d.group.members.find((m) => m.id !== d.id);
    const res = await as(d.token)
      .post(`/api/groups/${d.group.id}/leave`)
      .send({ action: "transfer", newOwnerId: rider.id });
    expect(res.status).toBe(200);
  };
  const route = {
    geometry: encodePolyline6([
      [-79.39, 43.66],
      [-79.3871, 43.6426],
    ]),
    distance: 1200,
    duration: 300,
    legs: [1200],
    checkpoints: [
      {
        id: "p1",
        name: "CN Tower",
        color: "#ff0000",
        location: { latitude: 43.6426, longitude: -79.3871 },
      },
    ],
  };
  const groupRow = (id) => prisma.group.findUnique({ where: { id } });
  const userRow = (u) => prisma.user.findUnique({ where: { id: u.user.id } });

  test.each([
    ["signing out", (d) => as(d.token).post("/api/auth/signout")],
    ["deleting the account", (d) => as(d.token).delete(`/api/users/${d.id}`)],
    ["the sweep", () => expireAllDemos().then(sweepDemos)],
  ])("passes to a real member when the demo ends by %s", async (_, end) => {
    const d = await demo();
    await leaveDemoGroup(d);
    const [a, b, c] = [
      await createUser(),
      await createUser(),
      await createUser(),
    ];
    const groupId = (await as(a.token).post("/api/groups")).body.id;
    const url = `/api/groups/${groupId}`;
    for (const u of [d, b, c]) {
      expect(
        (
          await as(u.token).post(
            `/api/groups/${await joinCodeOf(groupId)}/join`,
          )
        ).status,
      ).toBe(200);
    }
    const destination = await as(c.token)
      .patch(`/api/users/${c.user.id}/destination`)
      .send({
        name: "CN Tower",
        address: "290 Bremner Blvd, Toronto",
        location: { latitude: 43.6426, longitude: -79.3871 },
      });
    expect(destination.status).toBe(200);
    expect((await as(b.token).post(`${url}/become-driver`)).status).toBe(200);
    expect((await as(b.token).put(`${url}/route`).send(route)).status).toBe(
      200,
    );
    expect((await as(b.token).post(`${url}/trip`)).status).toBe(201);
    const handed = await as(a.token)
      .post(`${url}/leave`)
      .send({ action: "transfer", newOwnerId: d.id });
    expect(handed.status).toBe(200);
    const events = [];
    (await connect(c.token)).onAny((event) => events.push(event));

    await end(d);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await groupRow(groupId)).toMatchObject({
      ownerId: b.user.id,
      driverId: b.user.id,
    });
    expect(await userRow(b)).toMatchObject({ groupId });
    expect(await userRow(c)).toMatchObject({
      groupId,
      destinationId: expect.any(String),
    });
    expect(await prisma.trip.findFirst({ where: { groupId } })).toMatchObject({
      status: "in_progress",
    });
    expect(events).toContain(E.OWNER_CHANGED);
    expect(events).not.toContain(E.GROUP_DELETED);
    expect(
      await prisma.user.count({ where: { demoExpiresAt: { not: null } } }),
    ).toBe(0);
  });

  test("passes on a group the visitor created", async () => {
    const d = await demo();
    await leaveDemoGroup(d);
    const b = await createUser();
    const created = await as(d.token).post("/api/groups");
    expect(created.status).toBe(201);
    const groupId = created.body.id;
    expect(
      (await as(b.token).post(`/api/groups/${await joinCodeOf(groupId)}/join`))
        .status,
    ).toBe(200);
    expect(await endDemo(d.id)).toBe(true);
    expect(await groupRow(groupId)).toMatchObject({ ownerId: b.user.id });
  });

  test("the demo's own group is still deleted after the visitor hands it to a rider", async () => {
    const d = await demo();
    const real = await createUser();
    expect(
      (await as(real.token).post(`/api/groups/${d.group.joinCode}/join`))
        .status,
    ).toBe(200);
    await leaveDemoGroup(d);
    await expireAllDemos();
    await sweepDemos();
    expect(await prisma.group.count()).toBe(0);
    expect(await userRow(real)).toMatchObject({ groupId: null });
  });
});

describe("a demo visitor", () => {
  test.each([
    ["signing out", (d) => as(d.token).post("/api/auth/signout")],
    ["deleting the account", (d) => as(d.token).delete(`/api/users/${d.id}`)],
  ])("ends the whole demo by %s", async (_, end) => {
    const real = await createUser();
    const d = await demo();
    expect((await end(d)).status).toBeLessThan(300);
    expect(await countRows()).toEqual({
      user: 1,
      place: 0,
      group: 0,
      trip: 0,
      tripParticipant: 0,
    });
    expect(await prisma.user.findFirst()).toMatchObject({ id: real.user.id });
    expect((await as(d.token).get("/api/auth/me")).status).toBe(401);
  });

  // The token is revoked by then, so nobody can ask again
  test.each([
    ["signing out", (d) => as(d.token).post("/api/auth/signout")],
    ["deleting the account", (d) => as(d.token).delete(`/api/users/${d.id}`)],
  ])("a failed end by %s leaves the demo to the next sweep", async (_, end) => {
    const before = await countRows();
    const d = await demo();
    vi.spyOn(prisma.trip, "deleteMany").mockRejectedValueOnce(
      new Error("deadlock"),
    );
    expect((await end(d)).status).toBe(500);
    const now = new Date();
    expect(
      await prisma.user.count({
        where: {
          OR: [{ id: d.id }, { demoVisitorId: d.id }],
          demoExpiresAt: { gt: now },
        },
      }),
    ).toBe(0);
    expect((await end(d)).status).toBe(401);
    expect(await sweepDemos()).toBe(4);
    expect(await countRows()).toEqual(before);
  });

  test("a sign-out cut short after the visitor is deleted", async () => {
    const before = await countRows();
    const d = await demo();
    const real = prisma.$transaction.bind(prisma);
    vi.spyOn(prisma, "$transaction")
      .mockImplementationOnce(real)
      .mockRejectedValueOnce(new Error("deadlock"));
    expect((await as(d.token).post("/api/auth/signout")).status).toBe(500);
    expect(await prisma.user.count({ where: { id: d.id } })).toBe(0);
    expect(
      await prisma.user.count({
        where: { demoVisitorId: d.id, demoExpiresAt: { gt: new Date() } },
      }),
    ).toBe(0);
    expect(await sweepDemos()).toBe(3);
    expect(await countRows()).toEqual(before);
  });

  test("is at the demo's start in a group it creates, and nowhere outside one", async () => {
    const { id, token, group } = await demo();
    const left = await as(token)
      .post(`/api/groups/${group.id}/leave`)
      .send({ action: "delete" });
    expect(left.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id } })).location).toBe(
      null,
    );
    const created = await as(token).post("/api/groups");
    expect(created.status).toBe(201);
    expect(created.body.members[0].location).toEqual(DEMO_START);
  });

  test("is at the demo's start when it rejoins by code", async () => {
    const { id, token, group } = await demo();
    const rider = group.members.find((m) => m.id !== id);
    const left = await as(token)
      .post(`/api/groups/${group.id}/leave`)
      .send({ action: "transfer", newOwnerId: rider.id });
    expect(left.status).toBe(200);
    const real = await createUser();
    expect(
      (await as(real.token).post(`/api/groups/${group.joinCode}/join`)).status,
    ).toBe(200);
    const socket = await connect(real.token);
    const joined = new Promise((resolve) => socket.once(E.NEW_MEMBER, resolve));

    const res = await as(token).post(`/api/groups/${group.joinCode}/join`);
    expect(res.status).toBe(200);
    expect(res.body.members.find((m) => m.id === id).location).toEqual(
      DEMO_START,
    );
    expect((await joined).user.location).toEqual(DEMO_START);
  });

  test("cannot upload a picture or send a position, but can rename", async () => {
    const { id, token } = await demo();
    const upload = await as(token)
      .patch(`/api/users/${id}`)
      .attach("avatar", Buffer.from("not checked"), {
        filename: "a.png",
        contentType: "image/png",
      });
    expect(upload.status).toBe(403);
    const position = await as(token)
      .patch(`/api/users/${id}/position?field=location`)
      .send({ latitude: 1, longitude: 2 });
    expect(position.status).toBe(403);
    const { location } = await prisma.user.findUnique({ where: { id } });
    expect(location).not.toEqual({ latitude: 1, longitude: 2 });

    const rename = await as(token)
      .patch(`/api/users/${id}`)
      .field("name", "Recruiter");
    expect(rename.status).toBe(200);
    expect(rename.body.name).toBe("Recruiter");
    // The app keeps treating it as a demo after a save
    expect(rename.body.demoExpiresAt).toEqual(expect.any(String));
  });
});
