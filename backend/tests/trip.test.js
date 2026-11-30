import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { lockGroup } from "../lib/groups.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import {
  connectSocket,
  createUser,
  encodePolyline6,
  startServer,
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
const next = (socket, event) =>
  new Promise((resolve) => socket.once(event, resolve));
// Every event a socket receives, in order
const record = (socket) => {
  const events = [];
  socket.onAny((event, payload) => events.push({ event, payload }));
  return events;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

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

const makeGroup = async (owner, ...members) => {
  const res = await as(owner).post("/api/groups");
  expect(res.status).toBe(201);
  for (const m of members) {
    expect((await as(m).post(`/api/groups/${res.body.id}/join`)).status).toBe(
      200,
    );
  }
  return res.body.id;
};

const stop = (id, name) => ({
  id,
  name,
  color: "#3366ff",
  location: { latitude: 43.65, longitude: -79.38 },
});
const route = (checkpoints, legs) => ({
  geometry: encodePolyline6([
    [-79.39, 43.66],
    [-79.38, 43.65],
  ]),
  distance: legs.reduce((a, b) => a + b, 0),
  duration: 600,
  legs,
  checkpoints,
});

const tripUrl = (groupId, action = "") =>
  `/api/groups/${groupId}/trip${action && `/${action}`}`;
const start = (u, groupId) => as(u).post(tripUrl(groupId));
const finish = (u, groupId, body) =>
  as(u).post(tripUrl(groupId, "finish")).send(body);
const preview = (u, groupId, body) =>
  as(u).post(tripUrl(groupId, "preview")).send(body);
const getTrip = (u, id) => as(u).get(`/api/trips/${id}`);
const setShare = (u, tripId, participantId, status) =>
  as(u).patch(`/api/trips/${tripId}/shares/${participantId}`).send({ status });
const putRoute = (u, groupId, body) =>
  as(u).put(`/api/groups/${groupId}/route`).send(body);

// The worked example: Dana drives from her start, picks up Ben (4 km) and Cal
// (6 km), drops Cal off (10 km) and Ben (12 km) and drives home (8 km)
const fuel = { gasPrice: 1.5, fuelEfficiency: 10 };
const exampleRoute = (dana, ben, cal) =>
  route(
    [
      stop(`${ben.user.id}:pickup`, "Ben"),
      stop(`${cal.user.id}:pickup`, "Cal"),
      stop(`${cal.user.id}:dropoff`, "Union Station"),
      stop(`${ben.user.id}:dropoff`, "Airport"),
      stop(`${dana.user.id}:dropoff`, "Home"),
    ],
    [4000.4, 6000, 10000, 12000, 8000],
  );

// Dana owns the group and drives it with Ben and Cal on the example route
const exampleGroup = async ({ startTrip = true } = {}) => {
  const dana = await createUser({ name: "Dana" });
  const ben = await createUser({ name: "Ben" });
  const cal = await createUser({ name: "Cal" });
  const groupId = await makeGroup(dana, ben, cal);
  expect(
    (await as(dana).post(`/api/groups/${groupId}/become-driver`)).status,
  ).toBe(200);
  expect(
    (await putRoute(dana, groupId, exampleRoute(dana, ben, cal))).status,
  ).toBe(200);
  let trip;
  if (startTrip) {
    const res = await start(dana, groupId);
    expect(res.status).toBe(201);
    trip = res.body;
  }
  const participant = (u) =>
    trip.participants.find((p) => p.userId === u.user.id);
  return { dana, ben, cal, groupId, trip, participant };
};

// Finishes the example trip with its fuel inputs and returns the breakdown
const finishExample = async (g, body = {}) => {
  const res = await finish(g.dana, g.groupId, { ...fuel, ...body });
  expect(res.status).toBe(200);
  return res.body;
};

describe("starting", () => {
  test("freezes the route and its participants, and tells the group", async () => {
    const g = await exampleGroup({ startTrip: false });
    const socket = await connect(g.ben);
    const started = next(socket, E.TRIP_STARTED);

    const res = await start(g.dana, g.groupId);
    expect(res.status).toBe(201);
    expect(res.body.participants).toHaveLength(3);
    expect(res.body.participants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: g.dana.user.id,
          name: "Dana",
          isDriver: true,
          share: null,
        }),
        expect.objectContaining({ userId: g.ben.user.id, isDriver: false }),
        expect.objectContaining({ userId: g.cal.user.id, isDriver: false }),
      ]),
    );
    expect((await started).trip).toEqual(res.body);

    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip).toEqual(res.body);

    const row = await prisma.trip.findUnique({ where: { id: res.body.id } });
    expect(row).toMatchObject({
      status: "in_progress",
      driverId: g.dana.user.id,
      legMeters: [4000, 6000, 10000, 12000, 8000],
      totalMeters: 40000,
    });
    expect(row.stops.map((s) => [s.kind, s.name])).toEqual([
      ["pickup", null],
      ["pickup", null],
      ["dropoff", "Union Station"],
      ["dropoff", "Airport"],
      ["dropoff", "Home"],
    ]);

    // Participants can read the planned legs before the trip is over
    const planned = await getTrip(g.ben, res.body.id);
    expect(planned.status).toBe(200);
    expect(planned.body).toMatchObject({
      status: "in_progress",
      finishedAt: null,
      totalCents: null,
      driverCents: null,
    });
    expect(planned.body.legs[0]).toEqual({
      from: "Start",
      to: "Pick up Ben",
      meters: 4000,
    });
  });

  test("a group without a trip says so", async () => {
    const g = await exampleGroup({ startTrip: false });
    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip).toBeNull();
  });

  test("only the driver can start one, and only one at a time", async () => {
    const g = await exampleGroup({ startTrip: false });
    const outsider = await createUser();
    expect((await start(g.ben, g.groupId)).status).toBe(403);
    expect((await start(outsider, g.groupId)).status).toBe(403);
    expect((await start(g.dana, "NOPE-NOPE")).status).toBe(404);

    const results = await Promise.all([
      start(g.dana, g.groupId),
      start(g.dana, g.groupId),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.trip.count()).toBe(1);
  });

  test("needs a route with leg distances and another member's stop", async () => {
    const dana = await createUser({ name: "Dana" });
    const ben = await createUser({ name: "Ben" });
    const groupId = await makeGroup(dana, ben);
    await as(dana).post(`/api/groups/${groupId}/become-driver`);
    const startError = async () => {
      const res = await start(dana, groupId);
      expect(res.status).toBe(409);
      return res.body.error;
    };

    expect(await startError()).toMatch(/route/);

    // Saved before routes had legs
    const old = route([stop(`${ben.user.id}:pickup`, "Ben")], [1000]);
    delete old.legs;
    await prisma.group.update({ where: { id: groupId }, data: { route: old } });
    expect(await startError()).toMatch(/Regenerate/);

    // Only the driver's own stop, and one of somebody not in the group
    await putRoute(
      dana,
      groupId,
      route(
        [stop("someone:pickup", "X"), stop(`${dana.user.id}:dropoff`, "Home")],
        [100, 200],
      ),
    );
    expect(await startError()).toMatch(/No other member/);

    // Ben dropped off before he is picked up
    await putRoute(
      dana,
      groupId,
      route(
        [
          stop(`${ben.user.id}:dropoff`, "Airport"),
          stop(`${ben.user.id}:pickup`, "Ben"),
        ],
        [100, 200],
      ),
    );
    expect(await startError()).toMatch(/picked up before/);
    expect(await prisma.trip.count()).toBe(0);
  });

  test("the route cannot change while a trip is in progress", async () => {
    const g = await exampleGroup();
    const changed = exampleRoute(g.dana, g.cal, g.ben);
    const res = await putRoute(g.dana, g.groupId, changed);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/trip is in progress/);
    expect((await putRoute(g.dana, g.groupId, {})).status).toBe(409);
    // Still only the driver hears about it
    expect((await putRoute(g.ben, g.groupId, changed)).status).toBe(403);

    await finishExample(g);
    expect((await putRoute(g.dana, g.groupId, changed)).status).toBe(200);
  });

  test("a member who joins during the trip is not on it", async () => {
    const g = await exampleGroup();
    const late = await createUser();
    expect((await as(late).post(`/api/groups/${g.groupId}/join`)).status).toBe(
      200,
    );
    const trip = await finishExample(g);
    expect(trip.participants.map((p) => p.userId)).not.toContain(late.user.id);
    expect((await getTrip(late, trip.id)).status).toBe(403);
  });
});

describe("cancelling", () => {
  test("the driver can cancel the trip, which deletes it", async () => {
    const g = await exampleGroup();
    const socket = await connect(g.cal);
    const cancelled = next(socket, E.TRIP_CANCELLED);

    expect((await as(g.ben).delete(tripUrl(g.groupId))).status).toBe(403);
    const res = await as(g.dana).delete(tripUrl(g.groupId));
    expect(res.status).toBe(200);
    expect(await cancelled).toMatchObject({ tripId: g.trip.id });
    expect(await prisma.trip.count()).toBe(0);
    expect(await prisma.tripParticipant.count()).toBe(0);
    expect((await as(g.dana).delete(tripUrl(g.groupId))).status).toBe(409);
    // The route may change again, and a new trip start
    expect((await putRoute(g.dana, g.groupId, {})).status).toBe(200);
  });

  test.each([
    [
      "stops being the driver",
      (g) => as(g.dana).post(`/api/groups/${g.groupId}/unbecome-driver`),
    ],
    [
      "leaves the group",
      (g) =>
        as(g.dana)
          .post(`/api/groups/${g.groupId}/leave`)
          .send({ action: "transfer", newOwnerId: g.ben.user.id }),
    ],
    [
      "deletes their account",
      (g) => as(g.dana).delete(`/api/users/${g.dana.user.id}`),
    ],
  ])("the trip is cancelled when the driver %s", async (_, act) => {
    const g = await exampleGroup();
    const socket = await connect(g.ben);
    const cancelled = next(socket, E.TRIP_CANCELLED);
    expect((await act(g)).status).toBeLessThan(300);
    expect(await cancelled).toMatchObject({ tripId: g.trip.id });
    expect(await prisma.trip.count()).toBe(0);
    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip).toBeNull();
  });

  test("deleting the group cancels its trip in progress", async () => {
    const dana = await createUser({ name: "Dana" });
    const ben = await createUser({ name: "Ben" });
    const owner = await createUser({ name: "Owner" });
    const groupId = await makeGroup(owner, dana, ben);
    await as(dana).post(`/api/groups/${groupId}/become-driver`);
    await putRoute(
      dana,
      groupId,
      route([stop(`${ben.user.id}:pickup`, "Ben")], [1000]),
    );
    expect((await start(dana, groupId)).status).toBe(201);
    const socket = await connect(ben);
    const cancelled = next(socket, E.TRIP_CANCELLED);

    const res = await as(owner)
      .post(`/api/groups/${groupId}/leave`)
      .send({ action: "delete" });
    expect(res.body.groupDeleted).toBe(true);
    expect(await cancelled).toMatchObject({
      message: expect.stringMatching(/group was deleted/),
    });
    expect(await prisma.trip.count()).toBe(0);
  });
});

describe("finishing", () => {
  test("splits the worked example and records the breakdown", async () => {
    const g = await exampleGroup();
    const ben = g.participant(g.ben);
    const cal = g.participant(g.cal);
    const dana = g.participant(g.dana);
    const watcher = await connect(g.cal);
    const finished = next(watcher, E.TRIP_FINISHED);

    const trip = await finishExample(g);
    expect(await finished).toMatchObject({ tripId: g.trip.id });
    expect(trip).toMatchObject({
      id: g.trip.id,
      groupId: g.groupId,
      status: "finished",
      gasPrice: 1.5,
      fuelEfficiency: 10,
      extras: [],
      totalMeters: 40000,
      computedTotalCents: 600,
      totalCents: 600,
      driverCents: 365,
    });
    expect(trip.participants.map((p) => [p.name, p.share])).toEqual([
      ["Dana", null],
      ["Ben", { amountCents: 185, status: "unpaid" }],
      ["Cal", { amountCents: 50, status: "unpaid" }],
    ]);
    expect(trip.legs).toEqual([
      {
        from: "Start",
        to: "Pick up Ben",
        meters: 4000,
        costCents: 60,
        aboard: [dana.id],
      },
      {
        from: "Pick up Ben",
        to: "Pick up Cal",
        meters: 6000,
        costCents: 90,
        aboard: [dana.id, ben.id],
      },
      {
        from: "Pick up Cal",
        to: "Drop off Cal at Union Station",
        meters: 10000,
        costCents: 150,
        aboard: [dana.id, ben.id, cal.id],
      },
      {
        from: "Drop off Cal at Union Station",
        to: "Drop off Ben at Airport",
        meters: 12000,
        costCents: 180,
        aboard: [dana.id, ben.id],
      },
      {
        from: "Drop off Ben at Airport",
        to: "Drop off Dana at Home",
        meters: 8000,
        costCents: 120,
        aboard: [dana.id],
      },
    ]);

    // The same breakdown for every participant, and the group is free again
    for (const u of [g.dana, g.ben, g.cal]) {
      expect((await getTrip(u, trip.id)).body).toEqual(trip);
    }
    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip).toBeNull();
    expect((await finish(g.dana, g.groupId, fuel)).status).toBe(409);
  });

  test("the preview gives the same split and saves nothing", async () => {
    const g = await exampleGroup();
    const body = {
      ...fuel,
      extras: [{ label: "Parking", amountCents: 900 }],
      overrideTotalCents: 1000,
    };
    const res = await preview(g.dana, g.groupId, body);
    expect(res.status).toBe(200);
    expect(
      await prisma.tripParticipant.count({
        where: { shareCents: { not: null } },
      }),
    ).toBe(0);
    expect(
      (await prisma.trip.findUnique({ where: { id: g.trip.id } })).status,
    ).toBe("in_progress");

    const trip = await finishExample(g, body);
    expect(res.body).toEqual({
      legs: trip.legs,
      extras: [{ label: "Parking", amountCents: 900 }],
      computedTotalCents: 1500,
      totalCents: 1000,
      shares: trip.participants
        .filter((p) => p.share)
        .map((p) => ({
          participantId: p.id,
          amountCents: p.share.amountCents,
        })),
      driverCents: trip.driverCents,
    });
    // Ben (185 + 300) and Cal (50 + 300) scaled by 1000/1500
    expect(res.body.shares.map((s) => s.amountCents)).toEqual([323, 233]);
    expect(trip.driverCents).toBe(1000 - 556);
  });

  test("riders who did not come are removed and pay nothing", async () => {
    const g = await exampleGroup();
    const cal = g.participant(g.cal);
    const trip = await finishExample(g, {
      removeParticipantIds: [cal.id],
      extras: [{ label: "Toll", amountCents: 300 }],
    });
    const byName = Object.fromEntries(
      trip.participants.map((p) => [p.name, p]),
    );
    expect(byName.Cal).toMatchObject({ removed: true, share: null });
    // Ben: 90/2 + 150/2 + 180/2 + 300/2
    expect(byName.Ben.share.amountCents).toBe(360);
    expect(trip.driverCents).toBe(900 - 360);
    // Cal was on the trip, so may still read it
    expect((await getTrip(g.cal, trip.id)).status).toBe(200);
  });

  test.each([
    ["the driver", (g) => [g.participant(g.dana).id]],
    ["somebody not on the trip", () => ["nobody"]],
  ])("removing %s is a 400", async (_, ids) => {
    const g = await exampleGroup();
    const res = await finish(g.dana, g.groupId, {
      ...fuel,
      removeParticipantIds: ids(g),
    });
    expect(res.status).toBe(400);
    expect(await prisma.trip.count({ where: { status: "finished" } })).toBe(0);
  });

  test.each([
    ["no gas price", { fuelEfficiency: 10 }],
    ["a gas price with 4 decimals", { ...fuel, gasPrice: 1.5591 }],
    ["a negative gas price", { ...fuel, gasPrice: -1 }],
    ["a fuel efficiency as text", { ...fuel, fuelEfficiency: "10" }],
    [
      "fractional cents",
      { ...fuel, extras: [{ label: "Toll", amountCents: 1.5 }] },
    ],
    ["an extra without a label", { ...fuel, extras: [{ amountCents: 100 }] }],
    ["a negative override", { ...fuel, overrideTotalCents: -1 }],
    ["an unknown field", { ...fuel, tip: 5 }],
    [
      "an override with nothing to scale",
      { ...fuel, gasPrice: 0, overrideTotalCents: 100 },
    ],
  ])("a finish with %s is a 400", async (_, body) => {
    const g = await exampleGroup();
    expect((await finish(g.dana, g.groupId, body)).status).toBe(400);
    expect((await preview(g.dana, g.groupId, body)).status).toBe(400);
  });

  test("gas prices keep three decimals", async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g, {
      gasPrice: 1.559,
      fuelEfficiency: 7.85,
    });
    expect(trip).toMatchObject({ gasPrice: 1.559, fuelEfficiency: 7.85 });
    // 40 km at 7.85 L/100km and 1.559/L
    expect(trip.computedTotalCents).toBe(Math.round(40 * 7.85 * 1.559));
  });

  test("the longest route at the highest prices still fits", async () => {
    const g = await exampleGroup({ startTrip: false });
    const stops = [
      stop(`${g.ben.user.id}:pickup`, "Ben"),
      ...Array.from({ length: 23 }, (_, i) => stop(`w${i}`, "Waypoint")),
    ];
    const longest = route(stops, Array(24).fill(20_000_000));
    expect((await putRoute(g.dana, g.groupId, longest)).status).toBe(200);
    expect((await start(g.dana, g.groupId)).status).toBe(201);
    const trip = await finishExample(g, {
      gasPrice: 10,
      fuelEfficiency: 100,
      extras: Array(10).fill({ label: "Toll", amountCents: 100_000 }),
    });
    // One cent per meter
    expect(trip.totalMeters).toBe(480_000_000);
    expect(trip.totalCents).toBe(480_000_000 + 1_000_000);
  });

  test("only the driver can preview or finish", async () => {
    const g = await exampleGroup();
    const outsider = await createUser();
    for (const u of [g.ben, outsider]) {
      expect((await preview(u, g.groupId, fuel)).status).toBe(403);
      expect((await finish(u, g.groupId, fuel)).status).toBe(403);
    }
    expect((await finish(g.dana, "NOPE-NOPE", fuel)).status).toBe(404);
  });

  test("two finishes at once record the trip once", async () => {
    const g = await exampleGroup();
    // Both requests have read nothing yet when they line up behind the lock
    // this transaction holds on the group
    let finishes;
    await prisma.$transaction(async (tx) => {
      await lockGroup(tx, g.groupId);
      finishes = Promise.all([
        finish(g.dana, g.groupId, fuel),
        finish(g.dana, g.groupId, { ...fuel, overrideTotalCents: 100 }),
      ]);
      for (let waiting = 0, tries = 0; waiting < 2 && tries < 50; tries++) {
        await settle();
        [{ waiting }] = await prisma.$queryRaw`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      }
    });
    const results = await finishes;
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const shares = await prisma.tripParticipant.findMany({
      where: { shareCents: { not: null } },
    });
    expect(shares).toHaveLength(2);
    const [winner] = results.filter((r) => r.status === 200);
    expect(shares.map((s) => s.shareCents).sort()).toEqual(
      winner.body.participants
        .filter((p) => p.share)
        .map((p) => p.share.amountCents)
        .sort(),
    );
  });

  test("the driver's fuel efficiency and last gas price are the next defaults", async () => {
    const g = await exampleGroup();
    const defaults = () => as(g.dana).get("/api/trips/defaults");
    expect((await defaults()).body).toEqual({
      gasPrice: null,
      fuelEfficiency: null,
    });
    await finishExample(g, { gasPrice: 1.629, fuelEfficiency: 8.4 });
    expect((await defaults()).body).toEqual({
      gasPrice: 1.629,
      fuelEfficiency: 8.4,
    });
    // A rider has no defaults of their own
    expect((await as(g.ben).get("/api/trips/defaults")).body).toEqual({
      gasPrice: null,
      fuelEfficiency: null,
    });
  });
});

describe("leaving and deleting", () => {
  test("a rider who leaves during the trip stays on it", async () => {
    const g = await exampleGroup();
    expect(
      (await as(g.cal).post(`/api/groups/${g.groupId}/leave`)).status,
    ).toBe(200);
    // Cal is no longer a member, but the trip still names him
    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip.participants.map((p) => p.name)).toContain(
      "Cal",
    );
    const socket = await connect(g.cal);
    const finished = next(socket, E.TRIP_FINISHED);

    const trip = await finishExample(g);
    expect(await finished).toMatchObject({ tripId: trip.id });
    expect(trip.participants.find((p) => p.name === "Cal").share).toEqual({
      amountCents: 50,
      status: "unpaid",
    });
    expect((await getTrip(g.cal, trip.id)).status).toBe(200);
  });

  test("finished trips and their shares outlive the group", async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g);
    const res = await as(g.dana)
      .post(`/api/groups/${g.groupId}/leave`)
      .send({ action: "delete" });
    expect(res.body.groupDeleted).toBe(true);

    const after = await getTrip(g.ben, trip.id);
    expect(after.status).toBe(200);
    expect(after.body).toEqual({ ...trip, groupId: null });
    const ben = g.participant(g.ben);
    expect((await setShare(g.ben, trip.id, ben.id, "marked_paid")).status).toBe(
      200,
    );
    expect((await setShare(g.dana, trip.id, ben.id, "confirmed")).status).toBe(
      200,
    );
  });

  test("a deleted account leaves its trips and shares behind as Deleted user", async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g);
    const ben = g.participant(g.ben);
    expect((await as(g.ben).delete(`/api/users/${g.ben.user.id}`)).status).toBe(
      204,
    );
    expect(
      (await as(g.dana).delete(`/api/users/${g.dana.user.id}`)).status,
    ).toBe(204);

    expect(
      await prisma.trip.findUnique({ where: { id: trip.id } }),
    ).toMatchObject({
      driverId: null,
    });
    const after = await getTrip(g.cal, trip.id);
    expect(after.status).toBe(200);
    expect(
      after.body.participants.map((p) => [p.userId, p.name, p.share]),
    ).toEqual([
      [null, "Deleted user", null],
      [null, "Deleted user", { amountCents: 185, status: "unpaid" }],
      [g.cal.user.id, "Cal", { amountCents: 50, status: "unpaid" }],
    ]);
    expect(after.body.legs[1]).toMatchObject({
      from: "Pick up Deleted user",
      aboard: [g.participant(g.dana).id, ben.id],
    });
    // Cal can still mark his share paid; nobody is left to confirm it
    const cal = g.participant(g.cal);
    expect((await setShare(g.cal, trip.id, cal.id, "marked_paid")).status).toBe(
      200,
    );
    const list = await as(g.cal).get("/api/trips");
    expect(list.body.trips[0]).toMatchObject({
      id: trip.id,
      driver: { userId: null, name: "Deleted user" },
      myShare: { participantId: cal.id, status: "marked_paid" },
    });
  });
});

describe("shares", () => {
  test("rider marks paid, may undo, the driver declines or confirms", async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g);
    const ben = g.participant(g.ben);
    const cal = g.participant(g.cal);
    const benSocket = await connect(g.ben);
    const danaSocket = await connect(g.dana);
    const calEvents = record(await connect(g.cal));
    const expectStatus = async (u, participant, status, code) => {
      const res = await setShare(u, trip.id, participant.id, status);
      expect(res.status).toBe(code);
      return res;
    };

    // Ben and Dana both hear about Ben's share; Cal does not
    const toBen = next(benSocket, E.SHARE_UPDATED);
    const toDana = next(danaSocket, E.SHARE_UPDATED);
    const marked = await expectStatus(g.ben, ben, "marked_paid", 200);
    expect(marked.body).toMatchObject({
      id: ben.id,
      name: "Ben",
      share: { amountCents: 185, status: "marked_paid" },
    });
    for (const event of await Promise.all([toBen, toDana])) {
      expect(event).toEqual({ tripId: trip.id, share: marked.body });
    }

    await expectStatus(g.ben, ben, "unpaid", 200);
    // Confirming needs a share marked paid, and only the driver confirms
    await expectStatus(g.dana, ben, "confirmed", 409);
    await expectStatus(g.dana, ben, "marked_paid", 403);
    await expectStatus(g.ben, ben, "marked_paid", 200);
    await expectStatus(g.ben, ben, "confirmed", 403);
    // Somebody else's share is not there for a rider
    await expectStatus(g.cal, ben, "unpaid", 404);
    // Declined, marked again, confirmed for good
    await expectStatus(g.dana, ben, "unpaid", 200);
    await expectStatus(g.ben, ben, "marked_paid", 200);
    await expectStatus(g.dana, ben, "confirmed", 200);
    await expectStatus(g.ben, ben, "unpaid", 409);
    await expectStatus(g.dana, ben, "unpaid", 409);

    // The driver has no share
    await expectStatus(g.dana, g.participant(g.dana), "marked_paid", 404);
    await expectStatus(g.cal, cal, "paid", 400);
    await settle();
    expect(calEvents).toEqual([]);
  });

  test("outsiders can neither read a trip nor touch its shares", async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g);
    const outsider = await createUser();
    expect((await getTrip(outsider, trip.id)).status).toBe(403);
    expect((await getTrip(outsider, "no-such-trip")).status).toBe(404);
    expect(
      (await setShare(outsider, trip.id, g.participant(g.ben).id, "unpaid"))
        .status,
    ).toBe(404);
    expect((await as(outsider).get("/api/trips")).body).toEqual({
      trips: [],
      nextCursor: null,
    });
  });
});

describe("listing", () => {
  test("lists the trips one drove or owes on, newest first, a page at a time", async () => {
    const g = await exampleGroup();
    await finishExample(g);
    // Ben's share is under a cent this time, so he has none
    const ids = [g.trip.id];
    for (let i = 0; i < 21; i += 1) {
      const started = await start(g.dana, g.groupId);
      ids.push(started.body.id);
      await finishExample(g, { gasPrice: 0.001, fuelEfficiency: 0.01 });
    }
    ids.reverse();

    const first = await as(g.dana).get("/api/trips");
    expect(first.body.trips.map((t) => t.id)).toEqual(ids.slice(0, 20));
    expect(first.body.nextCursor).toBe(ids[19]);
    const second = await as(g.dana).get(
      `/api/trips?cursor=${first.body.nextCursor}`,
    );
    expect(second.body.trips.map((t) => t.id)).toEqual(ids.slice(20));
    expect(second.body.nextCursor).toBeNull();
    expect(second.body.trips.at(-1)).toMatchObject({
      isDriver: true,
      totalCents: 600,
      totalMeters: 40000,
      driver: { userId: g.dana.user.id, name: "Dana" },
      myShare: null,
      shares: [
        expect.objectContaining({ name: "Ben", amountCents: 185 }),
        expect.objectContaining({ name: "Cal", amountCents: 50 }),
      ],
    });

    const ben = await as(g.ben).get("/api/trips");
    expect(ben.body.trips).toHaveLength(1);
    expect(ben.body.trips[0]).toMatchObject({
      id: ids.at(-1),
      isDriver: false,
      myShare: {
        participantId: g.participant(g.ben).id,
        amountCents: 185,
        status: "unpaid",
      },
    });
    expect((await as(g.ben).get("/api/trips?page=2")).status).toBe(400);
    expect((await as(g.ben).get("/api/trips?cursor=gone")).body).toEqual({
      trips: [],
      nextCursor: null,
    });
  });

  test("trips in progress are not listed", async () => {
    const g = await exampleGroup();
    expect((await as(g.dana).get("/api/trips")).body.trips).toEqual([]);
  });
});
