import { randomUUID } from "node:crypto";
import request from "supertest";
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
import { logger } from "../lib/logger.js";
import { announceRemoval, removeMember } from "../lib/groups.js";
import { MAX_GROUP_SIZE } from "../lib/groups.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import {
  connectSocket,
  createUser,
  encodePolyline6,
  startServer,
  joinCodeOf,
} from "./helpers.js";

let srv;
const open = [];
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => open.splice(0).forEach((s) => s.close()));
afterAll(() => srv.close());

const connect = async (u) => {
  const socket = await connectSocket(srv, u.token);
  open.push(socket);
  return socket;
};

const as = (u) =>
  new Proxy(
    {},
    {
      get: (_, method) => (url) =>
        request(srv.server)
          [method](url)
          .set("Authorization", `Bearer ${u.token}`),
    },
  );

// Every event a socket receives, in order
const record = (socket) => {
  const events = [];
  socket.onAny((event, payload) => events.push({ event, payload }));
  return events;
};
// Lets any broadcast still in flight arrive before asserting on it
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

// Waits until another connection is waiting for a row lock
const lockWaiter = async () => {
  for (let waiting = 0; !waiting;) {
    await settle();
    [{ waiting }] = await prisma.$queryRaw`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND datname = current_database()`;
  }
};

const users = (n) => Promise.all(Array.from({ length: n }, () => createUser()));

// Owner creates a group and the others join it one after another, so the
// join order is the argument order
const makeGroup = async (owner, ...members) => {
  const res = await as(owner).post("/api/groups");
  expect(res.status).toBe(201);
  for (const m of members) {
    const join = await as(m).post(`/api/groups/${res.body.joinCode}/join`);
    expect(join.status).toBe(200);
  }
  return res.body.id;
};

const leave = (u, groupId, body) =>
  as(u).post(`/api/groups/${groupId}/leave`).send(body);
const becomeDriver = (u, groupId) =>
  as(u).post(`/api/groups/${groupId}/become-driver`);
const putRoute = (u, groupId, body) =>
  as(u).put(`/api/groups/${groupId}/route`).send(body);
const setDestination = (u) =>
  as(u)
    .patch(`/api/users/${u.user.id}/destination`)
    .send({
      name: "CN Tower",
      address: "290 Bremner Blvd, Toronto",
      location: { latitude: 43.6426, longitude: -79.3871 },
    });

describe("authentication", () => {
  test.each([
    ["post", "/api/groups"],
    ["get", "/api/groups/ABCD-EFGH"],
    ["post", "/api/groups/ABCD-EFGH/join"],
    ["post", "/api/groups/ABCD-EFGH/leave"],
    ["post", "/api/groups/ABCD-EFGH/become-driver"],
    ["post", "/api/groups/ABCD-EFGH/unbecome-driver"],
    ["put", "/api/groups/ABCD-EFGH/route"],
    ["delete", "/api/groups/ABCD-EFGH/members/x"],
    ["post", "/api/groups/ABCD-EFGH/join-code"],
    ["get", "/api/users/me/group"],
  ])("%s %s without a token is 401", async (method, path) => {
    const res = await request(srv.server)[method](path);
    expect(res.status).toBe(401);
  });
});

const home = {
  name: "Home",
  address: "1 Main St",
  location: { latitude: 43.7, longitude: -79.4 },
};
// Gives u a destination without the API, which only sets one in a group
const storeDestination = (u) =>
  prisma.user.update({
    where: { id: u.user.id },
    data: { destination: { create: home } },
  });

// Runs send() while m's destination changes as in a destination update: m's
// row is locked first, and the new Place replaces the old once send()'s
// request waits for a lock. Returns send()'s response.
const swapDestinationDuring = async (m, send) => {
  let pending;
  await prisma.$transaction(async (tx) => {
    const [{ destinationId }] = await tx.$queryRaw`
      SELECT "destinationId" FROM "User" WHERE id = ${m.user.id} FOR UPDATE`;
    pending = send().then((res) => res);
    await lockWaiter();
    const { id } = await tx.place.create({ data: home });
    await tx.user.update({
      where: { id: m.user.id },
      data: { destinationId: id },
    });
    await tx.place.delete({ where: { id: destinationId } });
  });
  return pending;
};

const groupRow = (id) => prisma.group.findUnique({ where: { id } });
const userRow = (u) => prisma.user.findUnique({ where: { id: u.user.id } });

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

describe("creating and joining", () => {
  test("a new group has a long random code and the creator as owner", async () => {
    const [a] = await users(1);
    const res = await as(a).post("/api/groups");
    expect(res.status).toBe(201);
    expect(res.body.joinCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    // The id is in page URLs, so it is not the code
    expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.owner.id).toBe(a.user.id);
    expect(res.body.members.map((m) => m.id)).toEqual([a.user.id]);
    expect(res.body.members[0].joinedGroupAt).toBeTruthy();
    expect((await userRow(a)).groupId).toBe(res.body.id);
  });

  test("only members can read a group", async () => {
    const [a, b, outsider] = await users(3);
    const groupId = await makeGroup(a, b);
    const res = await as(b).get(`/api/groups/${groupId}`);
    expect(res.status).toBe(200);
    expect(res.body.members.map((m) => m.id)).toEqual(
      [a, b].map((u) => u.user.id),
    );
    const denied = await as(outsider).get(`/api/groups/${groupId}`);
    expect(denied.status).toBe(404);
    expect(denied.body).toEqual({ error: "Group not found" });
    const missing = await as(outsider).get("/api/groups/NOPE-NOPE");
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(denied.body);
  });

  test("creating or joining while already in a group is a 409", async () => {
    const [a, b, c] = await users(3);
    const first = await makeGroup(a, b);
    const other = await makeGroup(c);
    const tab = record(await connect(b));

    for (const owner of [a, b]) {
      const res = await as(owner).post("/api/groups");
      expect(res.status).toBe(409);
      expect(res.body.error).toBe(
        "You are already in a group. Leave it first.",
      );
    }
    expect(
      (await as(b).post(`/api/groups/${await joinCodeOf(other)}/join`)).status,
    ).toBe(409);
    expect(
      (await as(b).post(`/api/groups/${await joinCodeOf(first)}/join`)).status,
    ).toBe(409);
    expect((await userRow(b)).groupId).toBe(first);
    expect(await prisma.group.count()).toBe(2);
    await settle();
    expect(tab).toEqual([]);
  });

  test("the creator's other tabs hear about the new group", async () => {
    const [a] = await users(1);
    const tab = record(await connect(a));
    const res = await as(a).post("/api/groups");
    expect(res.status).toBe(201);
    await settle();
    expect(tab).toEqual([
      { event: E.GROUP_JOINED, payload: { groupId: res.body.id } },
    ]);
  });

  test("the joiner's other tabs hear about the group, the members about the joiner", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a);
    const ownerGot = record(await connect(a));
    const otherTab = record(await connect(b));
    expect(
      (await as(b).post(`/api/groups/${await joinCodeOf(groupId)}/join`))
        .status,
    ).toBe(200);
    await settle();
    expect(ownerGot.map((e) => e.event)).toEqual([E.NEW_MEMBER]);
    expect(otherTab).toEqual([{ event: E.GROUP_JOINED, payload: { groupId } }]);
  });

  test("the user's group lists members longest-standing first", async () => {
    const [a, b, c] = await users(3);
    await makeGroup(a, c, b);
    // Updating a row moves it in the table, so unordered reads change order
    await prisma.user.update({
      where: { id: c.user.id },
      data: { location: { latitude: 1, longitude: 1 } },
    });
    const res = await as(a).get("/api/users/me/group");
    expect(res.status).toBe(200);
    expect(res.body.members.map((m) => m.id)).toEqual(
      [a, c, b].map((u) => u.user.id),
    );
  });

  test("parallel creates by one user make one group", async () => {
    const [a] = await users(1);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(a).post("/api/groups")),
    );
    expect(results.map((r) => r.status).sort()).toEqual([
      201, 409, 409, 409, 409,
    ]);
    expect(await prisma.group.count()).toBe(1);
  });

  test("a unique constraint violation is a 409, not a 500", async () => {
    const [a, b] = await users(2);
    // Left over from before joins were checked: a owns a group it is not in
    await prisma.group.create({
      data: { id: "OLD-0001", joinCode: "OLD-0001", ownerId: a.user.id },
    });
    expect((await as(a).post("/api/groups")).status).toBe(409);
    expect((await as(b).post("/api/groups")).status).toBe(201);
  });

  test("a code is matched in any case", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a);
    const code = await joinCodeOf(groupId);
    const joined = await as(b).post(`/api/groups/${code.toLowerCase()}/join`);
    expect(joined.status).toBe(200);
    expect(joined.body.id).toBe(groupId);
    expect((await userRow(b)).groupId).toBe(groupId);
    // A group from before join codes kept its id as its code, which was
    // lowercase before codes were uppercase
    await prisma.group.create({
      data: { id: "ab3-042", joinCode: "ab3-042", ownerId: c.user.id },
    });
    const old = await as(c).post("/api/groups/AB3-042/join");
    expect(old.status).toBe(200);
    expect((await userRow(c)).groupId).toBe("ab3-042");
  });

  test("an unknown code is a 404 and guessing codes gets rate limited", async () => {
    const [a] = await users(1);
    const guesses = [];
    for (let i = 0; i < 12; i += 1) {
      guesses.push((await as(a).post(`/api/groups/NOPE-${i}/join`)).status);
    }
    expect(guesses.slice(0, 5)).toEqual([404, 404, 404, 404, 404]);
    expect(guesses).toContain(429);
  });

  test("parallel code guesses get no more attempts than sequential ones", async () => {
    const [owner, a] = await users(2);
    const groupId = await makeGroup(owner);
    // The right code among them is refused or looked up
    const results = await Promise.all(
      [
        ...Array.from({ length: 14 }, (_, i) => `NOPE-${i}`),
        await joinCodeOf(groupId),
      ].map((code) => as(a).post(`/api/groups/${code}/join`)),
    );
    const count = (status) => results.filter((r) => r.status === status).length;
    // A join that succeeds gives its point back once it has answered, so a
    // guess still waiting may take it; wrong codes stop at ten either way
    expect(count(404)).toBeLessThanOrEqual(10);
    expect(count(404) + count(200)).toBeGreaterThanOrEqual(10);
    expect(count(404) + count(200) + count(429)).toBe(15);
  });

  test("joining and leaving again and again is not rate limited", async () => {
    const [owner, b] = await users(2);
    const groupId = await makeGroup(owner);
    for (let i = 0; i < 12; i++) {
      expect(
        (await as(b).post(`/api/groups/${await joinCodeOf(groupId)}/join`))
          .status,
      ).toBe(200);
      expect((await leave(b, groupId)).status).toBe(200);
    }
  });

  test("joining or creating deletes a destination left from before", async () => {
    const [a, b, c] = await users(3);
    // Stored outside a group before that was refused
    await storeDestination(b);
    await storeDestination(c);
    const groupId = await makeGroup(a);
    const got = record(await connect(a));
    const joined = await as(b).post(
      `/api/groups/${await joinCodeOf(groupId)}/join`,
    );
    expect(joined.status).toBe(200);
    expect(
      joined.body.members.find((m) => m.id === b.user.id).destination,
    ).toBeNull();
    const created = await as(c).post("/api/groups");
    expect(created.status).toBe(201);
    expect(created.body.members[0].destination).toBeNull();
    expect(await prisma.place.count()).toBe(0);
    await settle();
    expect(got).toEqual([
      {
        event: E.NEW_MEMBER,
        payload: {
          user: expect.objectContaining({ id: b.user.id, destination: null }),
        },
      },
    ]);
  });

  test(`a group holds at most ${MAX_GROUP_SIZE} members`, async () => {
    const [owner, ...rest] = await users(MAX_GROUP_SIZE + 1);
    const groupId = await makeGroup(owner, ...rest.slice(0, -2));
    const [last, extra] = rest.slice(-2);
    // The last free seat goes to exactly one of two parallel joins
    const results = await Promise.all([
      as(last).post(`/api/groups/${await joinCodeOf(groupId)}/join`),
      as(extra).post(`/api/groups/${await joinCodeOf(groupId)}/join`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.user.count({ where: { groupId } })).toBe(
      MAX_GROUP_SIZE,
    );
  });
});

describe("driver", () => {
  test("parallel become-driver requests elect exactly one driver", async () => {
    const [owner, ...members] = await users(6);
    const groupId = await makeGroup(owner, ...members);
    const watcher = await connect(owner);
    const got = record(watcher);

    const results = await Promise.all(
      members.map((m) => becomeDriver(m, groupId)),
    );
    const winners = results.filter((r) => r.status === 200);
    expect(winners).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    const driverId = winners[0].body.driver.id;
    expect((await groupRow(groupId)).driverId).toBe(driverId);

    await settle();
    expect(got.filter((e) => e.event === E.DRIVER_CHANGED)).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          driver: expect.objectContaining({ id: driverId }),
        }),
      }),
    ]);
  });

  test("only members can become driver", async () => {
    const [a, b, outsider] = await users(3);
    const groupId = await makeGroup(a, b);
    expect((await becomeDriver(outsider, groupId)).status).toBe(404);
    expect((await becomeDriver(outsider, "NOPE-NOPE")).status).toBe(404);
    expect((await groupRow(groupId)).driverId).toBeNull();
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    const taken = await becomeDriver(b, groupId);
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual({ error: "Group already has a driver" });
  });

  test("unbecoming the driver clears the route and tells the group", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    expect((await becomeDriver(b, groupId)).status).toBe(200);
    expect((await putRoute(b, groupId, route)).status).toBe(200);
    const watcher = record(await connect(a));

    expect(
      (await as(a).post(`/api/groups/${groupId}/unbecome-driver`)).status,
    ).toBe(403);
    const res = await as(b).post(`/api/groups/${groupId}/unbecome-driver`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ driver: null, route: null });
    await settle();
    expect(watcher).toEqual([
      {
        event: E.DRIVER_CHANGED,
        payload: expect.objectContaining({ driver: null }),
      },
      { event: E.ROUTE_UPDATED, payload: { route: null } },
    ]);
  });
});

test("non-members cannot tell an existing group from a missing one", async () => {
  const [a, b, outsider] = await users(3);
  const groupId = await makeGroup(a, b);
  expect((await becomeDriver(a, groupId)).status).toBe(200);
  expect((await putRoute(a, groupId, route)).status).toBe(200);
  const fuel = { gasPrice: 1.5, fuelEfficiency: 10 };
  const requests = [
    (id) => as(outsider).get(`/api/groups/${id}`),
    (id) => leave(outsider, id),
    (id) => becomeDriver(outsider, id),
    (id) => as(outsider).post(`/api/groups/${id}/unbecome-driver`),
    (id) => putRoute(outsider, id, route),
    (id) => as(outsider).post(`/api/groups/${id}/trip`),
    (id) => as(outsider).delete(`/api/groups/${id}/trip`),
    (id) =>
      as(outsider)
        .put(`/api/groups/${id}/trip/progress`)
        .send({ from: 0, doneStops: 1, stopId: null }),
    (id) => as(outsider).post(`/api/groups/${id}/trip/preview`).send(fuel),
    (id) => as(outsider).post(`/api/groups/${id}/trip/finish`).send(fuel),
    (id) => as(outsider).delete(`/api/groups/${id}/members/${b.user.id}`),
    (id) => as(outsider).post(`/api/groups/${id}/join-code`),
  ];
  const answers = async () => {
    for (const send of requests) {
      const [real, missing] = [await send(groupId), await send("NOPE-NOPE")];
      expect(real.status).toBe(404);
      expect(real.body).toEqual({ error: "Group not found" });
      expect(missing.body).toEqual(real.body);
    }
  };
  await answers();
  expect((await as(a).post(`/api/groups/${groupId}/trip`)).status).toBe(201);
  await answers();
});

describe("route", () => {
  test("only the driver can set or clear the route", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    expect((await putRoute(a, groupId, route)).status).toBe(403);
    expect((await becomeDriver(b, groupId)).status).toBe(200);
    expect((await putRoute(a, groupId, route)).status).toBe(403);
    expect((await putRoute(a, groupId, {})).status).toBe(403);

    const set = await putRoute(b, groupId, route);
    expect(set.status).toBe(200);
    expect(set.body.route).toEqual(route);
    // Only the fields clients read are stored, in the order the driver chose
    const stops = Array.from({ length: 24 }, (_, i) => ({
      ...route.checkpoints[0],
      id: `p${i}`,
    }));
    const extra = await putRoute(b, groupId, {
      ...route,
      legs: Array(24).fill(50),
      checkpoints: stops.map((stop) => ({
        ...stop,
        email: "someone@example.com",
        location: { ...stop.location, accuracy: 5 },
      })),
      junk: "x".repeat(100),
    });
    expect(extra.status).toBe(200);
    expect(extra.body.route).toEqual({
      ...route,
      legs: Array(24).fill(50),
      checkpoints: stops,
    });
    const cleared = await putRoute(b, groupId, {});
    expect(cleared.status).toBe(200);
    expect(cleared.body.route).toBeNull();
  });

  test.each([
    ["an array", [1, 2]],
    ["no geometry", { ...route, geometry: undefined }],
    [
      "a GeoJSON geometry",
      { ...route, geometry: { type: "LineString", coordinates: [] } },
    ],
    ["a geometry that is not a polyline", { ...route, geometry: "ab cd" }],
    ["a geometry too short for two points", { ...route, geometry: "??" }],
    [
      "a geometry cut off mid-value",
      { ...route, geometry: route.geometry.slice(0, -1) },
    ],
    // Clients cannot fit the map to a point off the earth
    [
      "a geometry with a latitude of 300",
      { ...route, geometry: "_ope{P??o}@" },
    ],
    [
      "a geometry with a latitude of 95",
      {
        ...route,
        geometry: encodePolyline6([
          [10, 95],
          [11, 95],
        ]),
      },
    ],
    [
      "a geometry with an odd number of values",
      { ...route, geometry: "?????" },
    ],
    [
      "a geometry value longer than 6 chunks",
      { ...route, geometry: "~~~~~~~???" },
    ],
    ["a string distance", { ...route, distance: "far" }],
    ["a negative duration", { ...route, duration: -1 }],
    ["checkpoints that are not a list", { ...route, checkpoints: "x" }],
    [
      "a checkpoint without a location",
      { ...route, checkpoints: [{ id: "p", name: "P", color: "#000" }] },
    ],
    [
      "a checkpoint without a name",
      { ...route, checkpoints: [{ ...route.checkpoints[0], name: undefined }] },
    ],
    [
      "a checkpoint with a name that is not text",
      { ...route, checkpoints: [{ ...route.checkpoints[0], name: 5 }] },
    ],
    [
      "too many checkpoints",
      { ...route, checkpoints: Array(25).fill(route.checkpoints[0]) },
    ],
    [
      "a checkpoint id longer than 256 characters",
      {
        ...route,
        checkpoints: [{ ...route.checkpoints[0], id: "x".repeat(257) }],
      },
    ],
    [
      "a color longer than 64 characters",
      {
        ...route,
        checkpoints: [{ ...route.checkpoints[0], color: "#".repeat(65) }],
      },
    ],
    ["no legs", { ...route, legs: undefined }],
    ["a negative leg", { ...route, legs: [-1] }],
    ["a leg that is not a number", { ...route, legs: ["1200"] }],
    // It would not fit the trip's 32-bit meters and cents
    ["a leg longer than 20,000 km", { ...route, legs: [20_000_001] }],
    ["more legs than checkpoints", { ...route, legs: [600, 600] }],
    [
      "two fewer legs than checkpoints",
      {
        ...route,
        legs: [100],
        checkpoints: Array(3).fill(route.checkpoints[0]),
      },
    ],
  ])("a route with %s is a 400", async (_, body) => {
    const [a] = await users(1);
    const groupId = await makeGroup(a);
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    expect((await putRoute(a, groupId, body)).status).toBe(400);
    expect((await groupRow(groupId)).route).toBeNull();
  });

  test("checkpoint ids and colors are short, and colors hex or hsl", async () => {
    const [a] = await users(1);
    const groupId = await makeGroup(a);
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    const [stop] = route.checkpoints;
    const res = await putRoute(a, groupId, {
      ...route,
      legs: [1, 2, 3],
      checkpoints: [
        { ...stop, id: "x".repeat(256), color: "hsl(210, 80%, 50%)" },
        { ...stop, id: "p2", color: "#000" },
        { ...stop, id: "p3", color: "#3366ff" },
      ],
    });
    expect(res.status).toBe(200);
  });

  test("checkpoint names are trimmed, and a blank one is still saved", async () => {
    const [a] = await users(1);
    const groupId = await makeGroup(a);
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    const [stop] = route.checkpoints;
    // A driver without a location: the route starts at the first stop
    const res = await putRoute(a, groupId, {
      ...route,
      legs: [1, 2],
      checkpoints: [
        { ...stop, id: "p1", name: "  CN Tower \n" },
        { ...stop, id: "p2", name: "   " },
        { ...stop, id: "p3", name: "" },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.route.checkpoints.map((c) => c.name)).toEqual([
      "CN Tower",
      "",
      "",
    ]);
    expect((await groupRow(groupId)).route).toEqual(res.body.route);
  });
});

describe("leaving", () => {
  test("a member who leaves loses their destination and the room is told", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    expect((await setDestination(b)).status).toBe(200);
    const ownerGot = record(await connect(a));
    const otherTab = record(await connect(b));

    const res = await leave(b, groupId);
    expect(res.status).toBe(200);
    expect(res.body.groupDeleted).toBe(false);
    expect(await userRow(b)).toMatchObject({
      groupId: null,
      destinationId: null,
      joinedGroupAt: null,
    });
    expect(await prisma.place.count()).toBe(0);

    await settle();
    const left = {
      event: E.MEMBER_LEFT,
      payload: expect.objectContaining({ userId: b.user.id }),
    };
    expect(ownerGot).toEqual([left]);
    // The leaver's other tabs hear it too, so they can leave the page
    expect(otherTab).toEqual([left]);
  });

  test("a driver who leaves frees the seat and clears the route", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(b, groupId)).status).toBe(200);
    expect((await putRoute(b, groupId, route)).status).toBe(200);
    const got = record(await connect(a));

    expect((await leave(b, groupId)).status).toBe(200);
    expect(await groupRow(groupId)).toMatchObject({
      driverId: null,
      route: null,
    });
    await settle();
    expect(got.map((e) => e.event)).toEqual([
      E.MEMBER_LEFT,
      E.DRIVER_CHANGED,
      E.ROUTE_UPDATED,
    ]);
    expect(got[1].payload.driver).toBeNull();
    expect(got[2].payload.route).toBeNull();

    // Somebody else can drive now
    expect((await becomeDriver(c, groupId)).status).toBe(200);
  });

  // b's pickup and drop-off, as the driver's client builds them
  const routeWithStopsOf = (b) => ({
    ...route,
    legs: [600, 600],
    checkpoints: ["pickup", "dropoff"].map((kind) => ({
      ...route.checkpoints[0],
      id: `${b.user.id}:${kind}`,
    })),
  });

  test("a rider who leaves takes their stops out of the route", async () => {
    const [a, b, c, d] = await users(4);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(c, groupId)).status).toBe(200);
    expect((await putRoute(c, groupId, routeWithStopsOf(b))).status).toBe(200);
    const got = record(await connect(a));

    expect((await leave(b, groupId)).status).toBe(200);
    expect((await groupRow(groupId)).route).toBeNull();
    await settle();
    expect(got).toEqual([
      expect.objectContaining({ event: E.MEMBER_LEFT }),
      { event: E.ROUTE_UPDATED, payload: { route: null } },
    ]);
    const joined = await as(d).post(
      `/api/groups/${await joinCodeOf(groupId)}/join`,
    );
    expect(joined.body.route).toBeNull();

    // The driver's page planned it again before hearing of the leave
    const stale = await putRoute(c, groupId, routeWithStopsOf(b));
    expect(stale.status).toBe(409);
    expect((await groupRow(groupId)).route).toBeNull();
  });

  test("an owner who hands the group over takes their stops out of the route", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(c, groupId)).status).toBe(200);
    expect((await putRoute(c, groupId, routeWithStopsOf(a))).status).toBe(200);
    const got = record(await connect(b));

    const res = await leave(a, groupId, {
      action: "transfer",
      newOwnerId: b.user.id,
    });
    expect(res.status).toBe(200);
    expect(await groupRow(groupId)).toMatchObject({
      ownerId: b.user.id,
      driverId: c.user.id,
      route: null,
    });
    await settle();
    expect(got.map((e) => e.event)).toEqual([
      E.MEMBER_LEFT,
      E.OWNER_CHANGED,
      E.ROUTE_UPDATED,
    ]);
  });

  test("a member without stops leaves the route as it is", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(c, groupId)).status).toBe(200);
    expect((await putRoute(c, groupId, route)).status).toBe(200);
    const got = record(await connect(a));

    expect((await leave(b, groupId)).status).toBe(200);
    expect((await groupRow(groupId)).route).toEqual(route);
    await settle();
    expect(got.map((e) => e.event)).toEqual([E.MEMBER_LEFT]);
  });

  test("an owner must choose between deleting and transferring", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    for (const body of [
      undefined,
      { action: "nonsense" },
      { action: "transfer" },
      { action: "transfer", newOwnerId: a.user.id },
      { action: "transfer", newOwnerId: randomUUID() },
    ]) {
      expect((await leave(a, groupId, body)).status).toBe(400);
    }
    // Worded for the toast it ends up in
    expect((await leave(a, groupId)).body.error).toBe(
      "Choose whether to hand the group to another member or delete it",
    );
    expect((await userRow(a)).groupId).toBe(groupId);
  });

  test("an owner can hand the group to a member of their choice", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    const got = record(await connect(b));

    const res = await leave(a, groupId, {
      action: "transfer",
      newOwnerId: c.user.id,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      groupDeleted: false,
      newOwnerId: c.user.id,
    });
    expect(await groupRow(groupId)).toMatchObject({
      ownerId: c.user.id,
      driverId: null,
    });
    await settle();
    expect(got.map((e) => e.event)).toEqual([
      E.MEMBER_LEFT,
      E.OWNER_CHANGED,
      E.DRIVER_CHANGED,
      E.ROUTE_UPDATED,
    ]);
    expect(got[1].payload.owner.id).toBe(c.user.id);
    // The new owner can leave with a choice of their own
    expect((await leave(c, groupId, { action: "delete" })).status).toBe(200);
  });

  test("an owner who deletes the group resets every member", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await setDestination(b)).status).toBe(200);
    expect((await becomeDriver(c, groupId)).status).toBe(200);
    const member = await connect(b);
    const got = record(member);

    const res = await leave(a, groupId, { action: "delete" });
    expect(res.status).toBe(200);
    expect(res.body.groupDeleted).toBe(true);
    expect(await groupRow(groupId)).toBeNull();
    for (const u of [a, b, c]) {
      expect(await userRow(u)).toMatchObject({
        groupId: null,
        destinationId: null,
      });
    }
    expect(await prisma.place.count()).toBe(0);

    await settle();
    expect(got.map((e) => e.event)).toEqual([E.GROUP_DELETED]);
    // Names who deleted it
    expect(got[0].payload.userId).toBe(a.user.id);
    expect(srv.io.sockets.adapter.rooms.has(groupId)).toBe(false);
    // Everybody is free to start again
    expect((await as(b).post("/api/groups")).status).toBe(201);
  });

  test("the last member leaving deletes the group without asking", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    expect((await leave(b, groupId)).status).toBe(200);
    // The leaver's own tabs hear it was them
    const got = record(await connect(a));
    const res = await leave(a, groupId);
    expect(res.status).toBe(200);
    expect(res.body.groupDeleted).toBe(true);
    expect(await groupRow(groupId)).toBeNull();
    await settle();
    expect(got.map((e) => e.event)).toEqual([E.GROUP_DELETED]);
    expect(got[0].payload.userId).toBe(a.user.id);
  });

  test("a member cannot delete the group by leaving", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    const res = await leave(b, groupId, { action: "delete" });
    expect(res.status).toBe(200);
    expect(res.body.groupDeleted).toBe(false);
    expect(await prisma.user.count({ where: { groupId } })).toBe(2);
  });

  test("leaving a group you are not in", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a);
    expect((await leave(b, groupId)).status).toBe(404);
    expect((await leave(b, "NOPE-NOPE")).status).toBe(404);
  });

  test("a destination changed while its member leaves leaves no Place", async () => {
    const [a, m] = await users(2);
    const groupId = await makeGroup(a, m);
    expect((await setDestination(m)).status).toBe(200);
    const res = await swapDestinationDuring(m, () => leave(m, groupId));
    expect(res.status).toBe(200);
    expect((await userRow(m)).destinationId).toBeNull();
    expect(await prisma.place.count()).toBe(0);
  });

  test("a destination changed while the owner deletes the group leaves no Place", async () => {
    const [a, m] = await users(2);
    const groupId = await makeGroup(a, m);
    expect((await setDestination(m)).status).toBe(200);
    const res = await swapDestinationDuring(m, () =>
      leave(a, groupId, { action: "delete" }),
    );
    expect(res.status).toBe(200);
    expect(await groupRow(groupId)).toBeNull();
    expect(await prisma.place.count()).toBe(0);
  });

  test("parallel leaves by every member leave no group behind", async () => {
    const [a, b, c, d] = await users(4);
    const groupId = await makeGroup(a, b, c, d);
    const results = await Promise.all([
      leave(a, groupId, { action: "delete" }),
      leave(b, groupId),
      leave(c, groupId),
      leave(d, groupId),
    ]);
    for (const r of results) expect([200, 404]).toContain(r.status);
    expect(await groupRow(groupId)).toBeNull();
    expect(await prisma.user.count({ where: { groupId: { not: null } } })).toBe(
      0,
    );
  });
});

describe("the owner's controls", () => {
  const remove = (u, groupId, m) =>
    as(u).delete(`/api/groups/${groupId}/members/${m.user.id}`);
  const newCode = (u, groupId) =>
    as(u).post(`/api/groups/${groupId}/join-code`);

  test("a removed member is out at once and hears nothing more", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await setDestination(b)).status).toBe(200);
    const removedTab = record(await connect(b));
    const ownerGot = record(await connect(a));

    const res = await remove(a, groupId, b);
    expect(res.status).toBe(200);
    expect(res.body.members.map((m) => m.id)).toEqual(
      [a, c].map((u) => u.user.id),
    );
    expect(await userRow(b)).toMatchObject({
      groupId: null,
      joinedGroupAt: null,
      destinationId: null,
      location: null,
    });
    expect(await prisma.place.count()).toBe(0);
    expect((await as(b).get(`/api/groups/${groupId}`)).status).toBe(404);
    await settle();
    const left = {
      event: E.MEMBER_LEFT,
      payload: { userId: b.user.id, username: b.user.name, removed: true },
    };
    expect(ownerGot).toEqual([left]);
    expect(removedTab).toEqual([left]);

    // The group goes on without them
    await as(a)
      .patch(`/api/users/${a.user.id}/position?field=location`)
      .send({ latitude: 43.7, longitude: -79.4 });
    expect((await setDestination(c)).status).toBe(200);
    expect((await becomeDriver(c, groupId)).status).toBe(200);
    expect((await newCode(a, groupId)).status).toBe(200);
    await settle();
    expect(ownerGot.length).toBeGreaterThan(1);
    expect(removedTab).toEqual([left]);
  });

  test("only the owner can remove members or change the code", async () => {
    const [a, b, c, outsider] = await users(4);
    const groupId = await makeGroup(a, b, c);
    const code = await joinCodeOf(groupId);

    const byMember = await remove(b, groupId, c);
    expect(byMember.status).toBe(403);
    expect(byMember.body).toEqual({
      error: "Only the owner can remove members",
    });
    expect((await remove(b, groupId, a)).status).toBe(403);
    const codeByMember = await newCode(b, groupId);
    expect(codeByMember.status).toBe(403);
    expect(codeByMember.body).toEqual({
      error: "Only the owner can change the code",
    });
    for (const res of [
      await remove(outsider, groupId, b),
      await newCode(outsider, groupId),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Group not found" });
    }
    // The owner leaves instead, choosing what happens to the group
    const self = await remove(a, groupId, a);
    expect(self.status).toBe(400);
    expect(self.body).toEqual({ error: "Leave the group instead" });
    const stranger = await remove(a, groupId, outsider);
    expect(stranger.status).toBe(404);
    expect(stranger.body).toEqual({ error: "That user is not in this group" });

    expect(await prisma.user.count({ where: { groupId } })).toBe(3);
    expect((await groupRow(groupId)).joinCode).toBe(code);
  });

  test("a new code replaces the old one at once", async () => {
    const [a, b, c, d] = await users(4);
    const groupId = await makeGroup(a, b);
    const oldCode = await joinCodeOf(groupId);
    const memberGot = record(await connect(b));

    const res = await newCode(a, groupId);
    expect(res.status).toBe(200);
    const { joinCode } = res.body;
    expect(joinCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(joinCode).not.toBe(oldCode);
    expect(res.body.id).toBe(groupId);
    await settle();
    expect(memberGot).toEqual([
      { event: E.JOIN_CODE_CHANGED, payload: { joinCode } },
    ]);

    const old = await as(c).post(`/api/groups/${oldCode}/join`);
    expect(old.status).toBe(404);
    expect(old.body).toEqual({ error: "Group not found" });
    // Nor does the id let anybody in
    expect((await as(c).post(`/api/groups/${groupId}/join`)).status).toBe(404);
    const joined = await as(d).post(
      `/api/groups/${joinCode.toLowerCase()}/join`,
    );
    expect(joined.status).toBe(200);
    expect(joined.body.id).toBe(groupId);
  });

  test("a group from before join codes keeps its code until a new one", async () => {
    const [a, b, c] = await users(3);
    // As the migration left it: the id is its code
    await prisma.group.create({
      data: { id: "ABCD-EF23", joinCode: "ABCD-EF23", ownerId: a.user.id },
    });
    await prisma.user.update({
      where: { id: a.user.id },
      data: { groupId: "ABCD-EF23", joinedGroupAt: new Date() },
    });
    expect((await as(b).post("/api/groups/abcd-ef23/join")).status).toBe(200);
    const { body } = await newCode(a, "ABCD-EF23");
    expect(body.id).toBe("ABCD-EF23");
    expect((await as(c).post("/api/groups/ABCD-EF23/join")).status).toBe(404);
    expect((await as(c).post(`/api/groups/${body.joinCode}/join`)).status).toBe(
      200,
    );
  });

  test("removing the driver during a trip is like the driver leaving", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(b, groupId)).status).toBe(200);
    expect((await putRoute(b, groupId, route)).status).toBe(200);
    const trip = await as(b).post(`/api/groups/${groupId}/trip`);
    expect(trip.status).toBe(201);
    const got = record(await connect(c));

    expect((await remove(a, groupId, b)).status).toBe(200);
    expect(await groupRow(groupId)).toMatchObject({
      driverId: null,
      route: null,
    });
    // A cancelled trip is not recorded
    expect(await prisma.trip.count()).toBe(0);
    await settle();
    expect(got).toEqual([
      {
        event: E.TRIP_CANCELLED,
        payload: expect.objectContaining({
          tripId: trip.body.id,
          message: `The trip was cancelled because ${b.user.name} is no longer the driver`,
        }),
      },
      expect.objectContaining({ event: E.MEMBER_LEFT }),
      {
        event: E.DRIVER_CHANGED,
        payload: expect.objectContaining({ driver: null }),
      },
      { event: E.ROUTE_UPDATED, payload: { route: null } },
    ]);
    // Somebody else can drive now
    expect((await becomeDriver(c, groupId)).status).toBe(200);
  });

  test("a rider removed during a trip stays on it, like one who leaves", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    // c's pickup and drop-off
    const withStops = {
      ...route,
      legs: [600, 600],
      checkpoints: ["pickup", "dropoff"].map((kind) => ({
        ...route.checkpoints[0],
        id: `${c.user.id}:${kind}`,
      })),
    };
    expect((await putRoute(a, groupId, withStops)).status).toBe(200);
    const trip = await as(a).post(`/api/groups/${groupId}/trip`);
    expect(trip.status).toBe(201);

    expect((await remove(a, groupId, c)).status).toBe(200);
    const after = await prisma.trip.findUnique({
      where: { id: trip.body.id },
      include: { participants: true },
    });
    expect(after.status).toBe("in_progress");
    expect(after.participants.map((p) => p.userId)).toContain(c.user.id);
    // Their stops stay, without where they were and are going
    expect(after.stops.every((stop) => !stop.location)).toBe(true);
    expect((await groupRow(groupId)).driverId).toBe(a.user.id);
  });
});

describe("deleting an account", () => {
  const deleteAccount = (u) => as(u).delete(`/api/users/${u.user.id}`);
  // Until a query is waiting for a lock that a test's transaction holds
  const lockWaiter = async () => {
    for (let waiting = 0; !waiting;) {
      await settle();
      [{ waiting }] = await prisma.$queryRaw`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()`;
    }
  };

  test("hands the group to the longest-standing member", async () => {
    const [a, b, c, d] = await users(4);
    const groupId = await makeGroup(a, c, b, d);
    expect((await becomeDriver(a, groupId)).status).toBe(200);
    const got = record(await connect(b));

    expect((await deleteAccount(a)).status).toBe(204);
    expect(await groupRow(groupId)).toMatchObject({
      ownerId: c.user.id,
      driverId: null,
    });
    await settle();
    expect(got.map((e) => e.event)).toEqual([
      E.MEMBER_LEFT,
      E.OWNER_CHANGED,
      E.DRIVER_CHANGED,
      E.ROUTE_UPDATED,
    ]);
  });

  test("deletes the group when nobody else is in it", async () => {
    const [a] = await users(1);
    const groupId = await makeGroup(a);
    expect((await setDestination(a)).status).toBe(200);

    expect((await deleteAccount(a)).status).toBe(204);
    expect(await groupRow(groupId)).toBeNull();
    expect(await prisma.place.count()).toBe(0);
  });

  test("does not fail when the user leaves the group at the same moment", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    let deletion;
    // b leaves in a transaction that holds the group lock until the deletion
    // has read b's group and is waiting for the lock
    await prisma.$transaction(async (tx) => {
      await removeMember(tx, groupId, b.user.id);
      deletion = deleteAccount(b).then((res) => res);
      await lockWaiter();
    });
    expect((await deletion).status).toBe(204);
    expect(await userRow(b)).toBeNull();
    expect(await groupRow(groupId)).toMatchObject({ ownerId: a.user.id });
  });

  test("announces a transfer even if the new owner was deleted after the commit", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    const got = record(await connect(c));
    const removal = await prisma.$transaction((tx) =>
      removeMember(tx, groupId, a.user.id, {
        action: "transfer",
        newOwnerId: b.user.id,
      }),
    );
    expect((await deleteAccount(b)).status).toBe(204);
    await announceRemoval(removal);
    await settle();
    const owners = got.filter((e) => e.event === E.OWNER_CHANGED);
    expect(owners.map((e) => e.payload.owner.id)).toEqual([
      c.user.id,
      b.user.id,
    ]);
  });

  test("a failed room move still announces the new owner", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    const got = record(await connect(b));
    const removal = await prisma.$transaction((tx) =>
      removeMember(tx, groupId, a.user.id, "auto"),
    );
    vi.spyOn(prisma.user, "findUnique").mockRejectedValueOnce(new Error("x"));
    const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
    await announceRemoval(removal);
    vi.restoreAllMocks();
    expect(logged).toHaveBeenCalled();
    await settle();
    expect(got.map((e) => e.event)).toEqual([E.MEMBER_LEFT, E.OWNER_CHANGED]);
  });

  test("removeMember returns the new owner's public fields", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    const member = await prisma.$transaction((tx) =>
      removeMember(tx, groupId, c.user.id),
    );
    expect(member.owner).toBeNull();
    const removal = await prisma.$transaction((tx) =>
      removeMember(tx, groupId, a.user.id, "auto"),
    );
    expect(removal.owner).toMatchObject({ id: b.user.id, name: b.user.name });
    expect(removal.owner).not.toHaveProperty("email");
  });

  test("removes a group the user creates at the same moment", async () => {
    const [a] = await users(1);
    let deletion;
    await prisma.$transaction(async (tx) => {
      await tx.group.create({
        data: { id: "TEST-RACE", joinCode: "TEST-RACE", ownerId: a.user.id },
      });
      await tx.user.update({
        where: { id: a.user.id },
        data: { groupId: "TEST-RACE", joinedGroupAt: new Date() },
      });
      deletion = deleteAccount(a).then((res) => res);
      await lockWaiter();
    });
    expect((await deletion).status).toBe(204);
    expect(await userRow(a)).toBeNull();
    expect(await groupRow("TEST-RACE")).toBeNull();
    expect(await prisma.group.count({ where: { ownerId: null } })).toBe(0);
  });

  test("announces a member who joins at the same moment", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a);
    const got = record(await connect(a));
    let deletion;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${groupId} FOR UPDATE`;
      await tx.user.update({
        where: { id: b.user.id },
        data: { groupId, joinedGroupAt: new Date() },
      });
      deletion = deleteAccount(b).then((res) => res);
      await lockWaiter();
    });
    expect((await deletion).status).toBe(204);
    expect(await userRow(b)).toBeNull();
    expect(await groupRow(groupId)).toMatchObject({ ownerId: a.user.id });
    await settle();
    expect(got).toContainEqual({
      event: E.MEMBER_LEFT,
      payload: expect.objectContaining({ userId: b.user.id }),
    });
  });

  test("a create after the deletion has locked the user fails cleanly", async () => {
    const [a] = await users(1);
    let create;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${a.user.id} FOR UPDATE`;
      create = as(a)
        .post("/api/groups")
        .then((res) => res);
      await lockWaiter();
      await tx.user.delete({ where: { id: a.user.id } });
    });
    expect((await create).status).toBeGreaterThanOrEqual(400);
    expect(await prisma.group.count()).toBe(0);
  });

  test("does not deadlock with an owner deleting the group", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    let deletion;
    await prisma.$transaction(async (tx) => {
      await removeMember(tx, groupId, a.user.id, { action: "delete" });
      deletion = deleteAccount(b).then((res) => res);
      await lockWaiter();
    });
    expect((await deletion).status).toBe(204);
    expect(await userRow(b)).toBeNull();
    expect(await groupRow(groupId)).toBeNull();
  });

  test("skips demo accounts when handing the group on", async () => {
    const [a, visitor, b] = await users(3);
    await prisma.user.update({
      where: { id: visitor.user.id },
      data: { demoExpiresAt: new Date(Date.now() + 60_000) },
    });
    const groupId = await makeGroup(a, visitor, b);
    expect((await deleteAccount(a)).status).toBe(204);
    expect(await groupRow(groupId)).toMatchObject({ ownerId: b.user.id });
  });

  test.each([
    ["outside a group", false],
    ["of a member", true],
  ])(
    "a destination changed during the deletion %s leaves no Place",
    async (_, inGroup) => {
      const [a, b] = await users(2);
      if (inGroup) await makeGroup(b, a);
      await storeDestination(a);
      const res = await swapDestinationDuring(a, () => deleteAccount(a));
      expect(res.status).toBe(204);
      expect(await userRow(a)).toBeNull();
      expect(await prisma.place.count()).toBe(0);
    },
  );

  test("a rider's deletion takes their stops out of the route", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(c, groupId)).status).toBe(200);
    expect(
      (
        await putRoute(c, groupId, {
          ...route,
          legs: [600],
          checkpoints: [
            { ...route.checkpoints[0], id: `${b.user.id}:dropoff` },
          ],
        })
      ).status,
    ).toBe(200);
    expect((await deleteAccount(b)).status).toBe(204);
    expect((await groupRow(groupId)).route).toBeNull();
  });

  test("a member's deletion only removes them", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    expect((await deleteAccount(b)).status).toBe(204);
    expect(await groupRow(groupId)).toMatchObject({ ownerId: a.user.id });
    expect(await prisma.user.count({ where: { groupId } })).toBe(1);
  });
});

// A concurrent request lands between a change's commit and the read of the
// group after it (findGroup is the only caller of prisma.group.findUnique)
describe("a change racing the read after it", () => {
  afterEach(() => vi.restoreAllMocks());

  const beforeNextRead = (change) => {
    const real = prisma.group.findUnique.bind(prisma.group);
    vi.spyOn(prisma.group, "findUnique").mockImplementationOnce(
      async (args) => {
        await change();
        return real(args);
      },
    );
  };
  const deleted = { error: "The group was deleted" };

  test("a join whose group is deleted is a 409 and announces nothing", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b);
    const code = await joinCodeOf(groupId);
    const got = record(await connect(b));
    const logged = vi.spyOn(logger, "error");
    beforeNextRead(() => leave(a, groupId, { action: "delete" }));

    const res = await as(c).post(`/api/groups/${code}/join`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual(deleted);
    expect(logged).not.toHaveBeenCalled();
    await settle();
    expect(got.map((e) => e.event)).toEqual([E.GROUP_DELETED]);
  });

  test("becoming the driver and giving it up at once announces it once", async () => {
    const [a, b] = await users(2);
    const groupId = await makeGroup(a, b);
    const got = record(await connect(a));
    beforeNextRead(() => as(b).post(`/api/groups/${groupId}/unbecome-driver`));

    const res = await becomeDriver(b, groupId);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "You are no longer the driver" });
    await settle();
    expect(got.filter((e) => e.event === E.DRIVER_CHANGED)).toEqual([
      {
        event: E.DRIVER_CHANGED,
        payload: expect.objectContaining({ driver: null }),
      },
    ]);
  });

  test("driver changes and routes are a 409 once the group is gone", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    beforeNextRead(() => leave(a, groupId, { action: "delete" }));
    expect((await becomeDriver(b, groupId)).body).toEqual(deleted);

    const other = await makeGroup(a, b, c);
    expect((await becomeDriver(b, other)).status).toBe(200);
    beforeNextRead(() => leave(a, other, { action: "delete" }));
    const res = await putRoute(b, other, route);
    expect(res.status).toBe(409);
    expect(res.body).toEqual(deleted);
  });

  test("giving up driving still cancels the trip when the group is gone", async () => {
    const [a, b, c] = await users(3);
    const groupId = await makeGroup(a, b, c);
    expect((await becomeDriver(b, groupId)).status).toBe(200);
    expect((await putRoute(b, groupId, route)).status).toBe(200);
    expect((await as(b).post(`/api/groups/${groupId}/trip`)).status).toBe(201);
    const rider = record(await connect(c));
    beforeNextRead(() => leave(a, groupId, { action: "delete" }));

    const res = await as(b).post(`/api/groups/${groupId}/unbecome-driver`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual(deleted);
    await settle();
    expect(rider.map((e) => e.event)).toContain(E.TRIP_CANCELLED);
  });
});

test("the readiness and status endpoints are gone", async () => {
  const [a] = await users(1);
  const ready = await as(a)
    .patch(`/api/users/${a.user.id}/isReady`)
    .send({ isReady: true });
  const status = await as(a)
    .patch(`/api/users/${a.user.id}/status`)
    .send({ location: { latitude: 1, longitude: 1 } });
  expect(ready.status).toBe(404);
  expect(status.status).toBe(404);
});
