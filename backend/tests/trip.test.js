import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { lockGroup } from "../lib/groups.js";
import { MAX_TRIP_STOPS, rerouteTrip } from "../lib/trips.js";
import { splitFare } from "../lib/fare.js";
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
const next = (socket, event) =>
  new Promise((resolve) => socket.once(event, resolve));
// Every event a socket receives, in order
const record = (socket) => {
  const events = [];
  socket.onAny((event, payload) => events.push({ event, payload }));
  return events;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
// The trip in progress as a member who does not drive sees it: without the
// location the driver measures a new route from
const asMember = (trip) => {
  const seen = { ...trip };
  delete seen.resumeFrom;
  return seen;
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

const makeGroup = async (owner, ...members) => {
  const res = await as(owner).post("/api/groups");
  expect(res.status).toBe(201);
  for (const m of members) {
    expect(
      (await as(m).post(`/api/groups/${res.body.joinCode}/join`)).status,
    ).toBe(200);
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
const putProgress = (u, groupId, body) =>
  as(u).put(tripUrl(groupId, "progress")).send(body);
// Checks the stops off up to doneStops, or undoes the last, as the driver
// sees the trip now: from its count, naming the stop
const progress = async (u, groupId, doneStops) => {
  const trip = await prisma.trip.findFirst({
    where: { groupId, status: "in_progress" },
  });
  const from = trip?.doneStops ?? 0;
  const stop = trip?.stops[Math.max(from, doneStops) - 1];
  return putProgress(u, groupId, { from, doneStops, stopId: stop?.id ?? null });
};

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
    const driverStarted = next(await connect(g.dana), E.TRIP_STARTED);

    const res = await start(g.dana, g.groupId);
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty("resumeFrom", null);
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
    expect((await started).trip).toStrictEqual(asMember(res.body));
    expect((await driverStarted).trip).toEqual(res.body);

    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip).toStrictEqual(asMember(res.body));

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
    expect((await start(outsider, g.groupId)).status).toBe(404);
    expect((await start(g.dana, "NOPE-NOPE")).status).toBe(404);

    const results = await Promise.all([
      start(g.dana, g.groupId),
      start(g.dana, g.groupId),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.trip.count()).toBe(1);
  });

  test("needs a route with leg distances and every pickup before its drop-off", async () => {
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

  test("the driver can go alone, and nobody owes anything", async () => {
    const dana = await createUser({ name: "Dana" });
    const groupId = await makeGroup(dana);
    await as(dana).post(`/api/groups/${groupId}/become-driver`);
    const here = { latitude: 43.7, longitude: -79.4 };
    await prisma.user.update({
      where: { id: dana.user.id },
      data: { location: here },
    });
    // A stop of somebody not in the group is nobody's. Only a route kept
    // from a trip they left during has one: a new one is refused.
    const kept = route(
      [stop("someone:pickup", "X"), stop(`${dana.user.id}:dropoff`, "Home")],
      [1000, 2000],
    );
    expect((await putRoute(dana, groupId, kept)).status).toBe(409);
    await prisma.group.update({
      where: { id: groupId },
      data: { route: kept },
    });
    const res = await start(dana, groupId);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ doneStops: 0, resumeFrom: here });
    expect(res.body.participants).toEqual([
      expect.objectContaining({ userId: dana.user.id, isDriver: true }),
    ]);
    expect(res.body.stops.map((s) => [s.id, s.kind])).toEqual([
      ["someone:pickup", null],
      [`${dana.user.id}:dropoff`, "dropoff"],
    ]);

    const trip = await finish(dana, groupId, fuel);
    expect(trip.status).toBe(200);
    expect(trip.body).toMatchObject({ totalCents: 45, driverCents: 45 });
    const list = await as(dana).get("/api/trips");
    expect(list.body.trips[0]).toMatchObject({ isDriver: true, shares: [] });
  });

  test("a member who joins during the trip is not on it until the route has their stop", async () => {
    const g = await exampleGroup();
    const late = await createUser();
    expect(
      (await as(late).post(`/api/groups/${await joinCodeOf(g.groupId)}/join`))
        .status,
    ).toBe(200);
    const trip = await finishExample(g);
    expect(trip.participants.map((p) => p.userId)).not.toContain(late.user.id);
    expect((await getTrip(late, trip.id)).status).toBe(403);
  });
});

describe("checking off stops", () => {
  test("the driver checks stops off in order and undoes the last, and the group hears it", async () => {
    const g = await exampleGroup();
    const socket = await connect(g.ben);
    const updated = next(socket, E.TRIP_UPDATED);
    const driverUpdated = next(await connect(g.dana), E.TRIP_UPDATED);

    const res = await progress(g.dana, g.groupId, 1);
    expect(res.status).toBe(200);
    // Each change bumps the revision, by which clients drop older updates
    expect(g.trip.revision).toBe(0);
    expect(res.body).toMatchObject({
      id: g.trip.id,
      doneStops: 1,
      revision: 1,
    });
    expect((await updated).trip).toStrictEqual(asMember(res.body));
    expect((await driverUpdated).trip).toEqual(res.body);

    // A repeated tap changes nothing; skipping a stop is refused
    const [first, second] = g.trip.stops.map((s) => s.id);
    const again = { from: 0, doneStops: 1, stopId: first };
    expect((await putProgress(g.dana, g.groupId, again)).body).toMatchObject({
      doneStops: 1,
      revision: 1,
    });
    expect((await progress(g.dana, g.groupId, 3)).status).toBe(400);
    expect((await progress(g.dana, g.groupId, 2)).body.doneStops).toBe(2);
    expect((await progress(g.dana, g.groupId, 1)).body.doneStops).toBe(1);
    const undoAgain = { from: 2, doneStops: 1, stopId: second };
    expect((await putProgress(g.dana, g.groupId, undoAgain)).status).toBe(200);
    expect((await progress(g.dana, g.groupId, -1)).status).toBe(400);

    for (let i = 2; i <= 5; i += 1) {
      expect((await progress(g.dana, g.groupId, i)).status).toBe(200);
    }
    // There are only five stops
    expect((await progress(g.dana, g.groupId, 6)).status).toBe(409);
  });

  test("applies only to the trip as the driver saw it", async () => {
    const g = await exampleGroup();
    const [first, second, third] = g.trip.stops.map((s) => s.id);
    await progress(g.dana, g.groupId, 1);
    await progress(g.dana, g.groupId, 2);
    const send = (from, doneStops, stopId) =>
      putProgress(g.dana, g.groupId, { from, doneStops, stopId });
    // A view still at the first stop neither checks off nor undoes one
    expect((await send(0, 1, first)).status).toBe(409);
    expect((await send(1, 2, second)).status).toBe(200);
    // Nor does one naming another stop than the next or the last done
    expect((await send(2, 3, first)).status).toBe(409);
    expect((await send(2, 1, first)).status).toBe(409);
    expect((await prisma.trip.findFirst()).doneStops).toBe(2);
    expect((await send(2, 3, third)).body.doneStops).toBe(3);

    for (const body of [
      { from: 3, doneStops: 3, stopId: third },
      { from: 1, doneStops: 3, stopId: third },
      { from: 3, doneStops: 4 },
      { from: 3, doneStops: 4, stopId: "x", extra: 1 },
    ]) {
      expect((await putProgress(g.dana, g.groupId, body)).status).toBe(400);
    }
  });

  test("only the driver can, and only during a trip", async () => {
    const g = await exampleGroup({ startTrip: false });
    expect((await progress(g.dana, g.groupId, 1)).status).toBe(409);
    await start(g.dana, g.groupId);
    expect((await progress(g.ben, g.groupId, 1)).status).toBe(403);
    const outsider = await createUser();
    expect((await progress(outsider, g.groupId, 1)).status).toBe(404);
    expect((await progress(g.dana, "NOPE-NOPE", 1)).status).toBe(404);
    const row = await prisma.trip.findFirst();
    expect(row.doneStops).toBe(0);
  });
});

describe("changing the route during a trip", () => {
  // Ben and Cal are picked up, Eve joins and the driver, 3 km past Cal, takes
  // the rest of the route through Eve's stops
  const lateRider = async () => {
    const g = await exampleGroup();
    await progress(g.dana, g.groupId, 1);
    await progress(g.dana, g.groupId, 2);
    const eve = await createUser({ name: "Eve" });
    await as(eve).post(`/api/groups/${await joinCodeOf(g.groupId)}/join`);
    const rest = {
      ...route(
        [
          stop(`${eve.user.id}:pickup`, "Eve"),
          stop(`${g.cal.user.id}:dropoff`, "Union Station"),
          stop(`${eve.user.id}:dropoff`, "Museum"),
          stop(`${g.ben.user.id}:dropoff`, "Airport"),
          stop(`${g.dana.user.id}:dropoff`, "Home"),
        ],
        [2000, 5000, 4000, 6000, 8000],
      ),
      drivenMeters: 3000,
    };
    return { ...g, eve, rest };
  };

  test("keeps the stops done and their legs, and a new rider joins the trip", async () => {
    const g = await lateRider();
    const socket = await connect(g.ben);
    const updated = next(socket, E.TRIP_UPDATED);
    const driverUpdated = next(await connect(g.dana), E.TRIP_UPDATED);

    const res = await putRoute(g.dana, g.groupId, g.rest);
    expect(res.status).toBe(200);
    // The group's route is only what is left
    expect(res.body.route.checkpoints).toHaveLength(5);
    expect(res.body.route).not.toHaveProperty("drivenMeters");
    const trip = res.body.activeTrip;
    expect((await updated).trip).toStrictEqual(asMember(trip));
    expect((await driverUpdated).trip).toEqual(trip);
    expect(trip.resumeFrom).toEqual(stop("x", "x").location);
    expect(trip.doneStops).toBe(2);
    // Two stops checked off, then the route changed
    expect(trip.revision).toBe(3);
    expect(trip.participants.map((p) => p.name).sort()).toEqual([
      "Ben",
      "Cal",
      "Dana",
      "Eve",
    ]);
    expect(trip.stops.map((s) => s.id)).toEqual([
      `${g.ben.user.id}:pickup`,
      `${g.cal.user.id}:pickup`,
      ...g.rest.checkpoints.map((c) => c.id),
    ]);
    const row = await prisma.trip.findUnique({ where: { id: trip.id } });
    // The leg to Eve also has the 3 km driven since Cal
    expect(row.legMeters).toEqual([4000, 6000, 5000, 5000, 4000, 6000, 8000]);
    expect(row.totalMeters).toBe(38000);

    // Eve pays only for the legs she was aboard
    const finished = await finishExample(g);
    const share = (name) =>
      finished.participants.find((p) => p.name === name).share?.amountCents;
    // 75/4 + 60/3 cents
    expect(share("Eve")).toBe(38);
    // 90/2 + 75/3 + 75/4 + 60/3 + 90/2
    expect(share("Ben")).toBe(153);
    // 75/3 + 75/4
    expect(share("Cal")).toBe(43);
    expect(finished.totalCents).toBe(570);
  });

  test("a check-off of the stop that was next before the route changed is refused", async () => {
    const g = await exampleGroup();
    const [benUp, calUp, ...rest] = exampleRoute(
      g.dana,
      g.ben,
      g.cal,
    ).checkpoints;
    const reordered = route(
      [calUp, benUp, ...rest],
      [6000, 4000, 10000, 12000, 8000],
    );
    expect((await putRoute(g.dana, g.groupId, reordered)).status).toBe(200);
    const send = (stopId) =>
      putProgress(g.dana, g.groupId, { from: 0, doneStops: 1, stopId });
    expect((await send(benUp.id)).status).toBe(409);
    expect((await send(calUp.id)).body.stops[0].id).toBe(calUp.id);
  });

  test("refuses a stop already done, or a route that does not start at the driver", async () => {
    const g = await lateRider();
    const again = route(
      [stop(`${g.ben.user.id}:pickup`, "Ben"), ...g.rest.checkpoints],
      [1000, ...g.rest.legs],
    );
    const res = await putRoute(g.dana, g.groupId, again);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already done/);

    const fromFirstStop = { ...g.rest, legs: g.rest.legs.slice(1) };
    expect((await putRoute(g.dana, g.groupId, fromFirstStop)).status).toBe(409);
    expect(
      (await putRoute(g.dana, g.groupId, { ...g.rest, drivenMeters: -1 }))
        .status,
    ).toBe(400);
    // Still only the driver may
    expect((await putRoute(g.ben, g.groupId, g.rest)).status).toBe(403);

    // Nothing changed
    const row = await prisma.trip.findFirst();
    expect(row.legMeters).toEqual([4000, 6000, 10000, 12000, 8000]);
    expect(await prisma.tripParticipant.count()).toBe(3);
  });

  test("a rider who leaves before their pickup leaves the trip, and a newcomer joins only with a pickup", async () => {
    const g = await lateRider();
    expect((await putRoute(g.dana, g.groupId, g.rest)).status).toBe(200);
    expect(
      (await as(g.eve).post(`/api/groups/${g.groupId}/leave`)).status,
    ).toBe(200);
    // Fay shares no location, so the route has only her drop-off
    const fay = await createUser({ name: "Fay" });
    await as(fay).post(`/api/groups/${await joinCodeOf(g.groupId)}/join`);
    const rest = route(
      [
        stop(`${g.cal.user.id}:dropoff`, "Union Station"),
        stop(`${fay.user.id}:dropoff`, "Mall"),
        stop(`${g.ben.user.id}:dropoff`, "Airport"),
        stop(`${g.dana.user.id}:dropoff`, "Home"),
      ],
      [5000, 1000, 6000, 8000],
    );
    const res = await putRoute(g.dana, g.groupId, rest);
    expect(res.status).toBe(200);
    const trip = res.body.activeTrip;
    expect(trip.participants.map((p) => p.name).sort()).toEqual([
      "Ben",
      "Cal",
      "Dana",
    ]);
    expect(trip.stops[3]).toMatchObject({ participantId: null, kind: null });
    expect(await prisma.tripParticipant.count()).toBe(3);

    // Neither pays for the legs before they would have come
    const finished = await finishExample(g);
    expect(finished.participants.map((p) => p.name).sort()).toEqual([
      "Ben",
      "Cal",
      "Dana",
    ]);
  });

  test("members see no stop's location, and the driver the one to measure from", async () => {
    const g = await exampleGroup();
    const here = { latitude: 43.7, longitude: -79.4 };
    await prisma.trip.updateMany({ data: { startLocation: here } });
    const seenBy = async (u) =>
      (await as(u).get(`/api/groups/${g.groupId}`)).body.activeTrip;
    const mine = async (u) =>
      (await as(u).get("/api/users/me/group")).body.activeTrip;
    expect((await seenBy(g.dana)).resumeFrom).toEqual(here);
    expect((await mine(g.dana)).resumeFrom).toEqual(here);
    for (const trip of [await seenBy(g.ben), await mine(g.ben)]) {
      expect(trip).not.toHaveProperty("resumeFrom");
      expect(JSON.stringify(trip)).not.toMatch(/latitude/);
    }

    const res = await progress(g.dana, g.groupId, 1);
    expect(res.body.resumeFrom).toEqual(stop("x", "x").location);
    expect((await seenBy(g.dana)).resumeFrom).toEqual(res.body.resumeFrom);
    expect(JSON.stringify(await seenBy(g.ben))).not.toMatch(/latitude/);
    expect(res.body.stops[0]).not.toHaveProperty("location");
    expect(res.body).not.toHaveProperty("startLocation");

    // Nor are the locations kept once the trip is over
    await finishExample(g);
    const row = await prisma.trip.findFirst();
    expect(row.startLocation).toBeNull();
    expect(row.stops.every((s) => !("location" in s))).toBe(true);
  });

  test("a trip started before stops had ids can be checked off but not rerouted", async () => {
    const g = await exampleGroup();
    const row = await prisma.trip.findFirst();
    const stops = row.stops.map(({ participantId, kind, name }) => ({
      participantId,
      kind,
      name,
    }));
    await prisma.trip.update({ where: { id: row.id }, data: { stops } });
    expect((await progress(g.dana, g.groupId, 1)).status).toBe(200);
    const res = await putRoute(
      g.dana,
      g.groupId,
      exampleRoute(g.dana, g.ben, g.cal),
    );
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Finish it first/);
    expect((await finishExample(g)).totalCents).toBe(600);
  });

  test("refuses a trip too long for its cents", () => {
    const trip = {
      stops: [{ id: "a", participantId: null, kind: null }],
      legMeters: [999_000_000],
      doneStops: 1,
      participants: [{ id: "pd", userId: "d", isDriver: true }],
    };
    const reroute = (meters) =>
      rerouteTrip(
        trip,
        {
          checkpoints: [{ id: "b", name: "B" }],
          legs: [meters],
        },
        [],
      );
    expect(reroute(1_000_000).totalMeters).toBe(1_000_000_000);
    expect(() => reroute(1_000_001)).toThrow(/too long/);
  });

  test("clearing the route leaves only the stops done", async () => {
    const g = await lateRider();
    expect((await putRoute(g.dana, g.groupId, {})).status).toBe(200);
    const row = await prisma.trip.findFirst();
    expect(row.stops).toHaveLength(2);
    expect(row.legMeters).toEqual([4000, 6000]);
  });

  test("keeps a rider aboard from the start without stops, listed last", async () => {
    const dana = await createUser({ name: "Dana" });
    const ben = await createUser({ name: "Ben" });
    const cal = await createUser({ name: "Cal" });
    const groupId = await makeGroup(dana, ben, cal);
    await as(dana).post(`/api/groups/${groupId}/become-driver`);
    // Cal is aboard from the start: she has a drop-off but no pickup
    const ids = (...names) => names.map((id) => stop(id, id));
    const [benUp, calDown, benDown, home] = ids(
      `${ben.user.id}:pickup`,
      `${cal.user.id}:dropoff`,
      `${ben.user.id}:dropoff`,
      `${dana.user.id}:dropoff`,
    );
    const first = route([benUp, calDown, benDown, home], [1, 2, 3, 4]);
    expect((await putRoute(dana, groupId, first)).status).toBe(200);
    expect((await start(dana, groupId)).status).toBe(201);
    const rest = route([benUp, benDown, home], [1000, 3000, 4000]);
    expect((await putRoute(dana, groupId, rest)).status).toBe(200);

    const finished = await finish(dana, groupId, fuel);
    const names = (trip) => trip.participants.map((p) => p.name);
    expect(names(finished.body)).toEqual(["Dana", "Ben", "Cal"]);
    const res = await getTrip(dana, finished.body.id);
    expect(names(res.body)).toEqual(["Dana", "Ben", "Cal"]);
  });

  test("a trip that starts at its first stop keeps one leg fewer than stops", () => {
    const trip = {
      stops: [
        { id: "a:pickup", participantId: "pa", kind: "pickup" },
        { id: "b", participantId: null, kind: null },
      ],
      legMeters: [500],
      doneStops: 0,
      participants: [{ id: "pd", userId: "d", isDriver: true }],
    };
    const legs = (doneStops) =>
      rerouteTrip(
        { ...trip, doneStops },
        {
          checkpoints: [{ id: "c", name: "C" }],
          legs: [700],
          drivenMeters: 100,
        },
        [],
      ).legMeters;
    // Before the first stop the drive there is not counted
    expect(legs(0)).toEqual([]);
    expect(legs(1)).toEqual([800]);
    expect(legs(2)).toEqual([500, 800]);

    // Nor once a rider aboard from the start who left is dropped off first
    const left = rerouteTrip(
      {
        stops: [
          { id: "r:dropoff", participantId: "pr", kind: "dropoff" },
          { id: "d:dropoff", participantId: "pd", kind: "dropoff" },
        ],
        legMeters: [500],
        doneStops: 0,
        participants: [
          { id: "pd", userId: "d", isDriver: true },
          { id: "pr", userId: "r", isDriver: false },
        ],
      },
      {
        checkpoints: [{ id: "d:dropoff", name: "Home" }],
        legs: [700],
        drivenMeters: 100,
      },
      ["d"],
    );
    expect(left.stops.map((s) => s.participantId)).toEqual(["pr", "pd"]);
    expect(left.doneStops).toBe(1);
    expect(left.legMeters).toEqual([0]);
  });

  // The example route's checkpoints, to send again in part
  const exampleStops = (g) => exampleRoute(g.dana, g.ben, g.cal).checkpoints;

  test("stores and sends only a stop's coordinates", async () => {
    const g = await exampleGroup();
    const [benUp, calUp, calOff, ...rest] = exampleStops(g);
    const at = benUp.location;
    const res = await putRoute(
      g.dana,
      g.groupId,
      route(
        [
          { ...benUp, location: { ...at, junk: "x" } },
          calUp,
          { ...calOff, name: "  Union Station " },
          ...rest,
        ],
        [4000, 6000, 10000, 12000, 8000],
      ),
    );
    expect(res.status).toBe(200);
    const row = await prisma.trip.findFirst();
    for (const s of row.stops) {
      expect(Object.keys(s.location).sort()).toEqual(["latitude", "longitude"]);
    }
    expect(row.stops[2].name).toBe("Union Station");

    const socket = await connect(g.dana);
    const updated = next(socket, E.TRIP_UPDATED);
    expect((await progress(g.dana, g.groupId, 1)).body.resumeFrom).toEqual(at);
    expect((await updated).trip.resumeFrom).toEqual(at);
    const group = await as(g.dana).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip.resumeFrom).toEqual(at);
  });

  test("refuses a trip with too many stops, but can always clear it", () => {
    const withDone = (n) => ({
      stops: Array.from({ length: n }, (_, i) => ({
        id: `s${i}`,
        participantId: null,
        kind: null,
      })),
      legMeters: Array(n).fill(0),
      doneStops: n,
      participants: [{ id: "pd", userId: "d", isDriver: true }],
    });
    const reroute = (trip, n) =>
      rerouteTrip(
        trip,
        {
          checkpoints: Array.from({ length: n }, (_, i) => ({
            id: `c${i}`,
            name: "C",
          })),
          legs: Array(n).fill(0),
        },
        ["d"],
      );
    expect(reroute(withDone(90), 10).stops).toHaveLength(MAX_TRIP_STOPS);
    expect(() => reroute(withDone(90), 11)).toThrow(/too many stops/);
    const over = withDone(MAX_TRIP_STOPS + 1);
    expect(rerouteTrip(over, null, ["d"]).stops).toHaveLength(
      MAX_TRIP_STOPS + 1,
    );
  });

  test("every deleted rider not yet picked up leaves the trip", () => {
    const trip = (doneStops) => ({
      stops: [
        { id: "a:pickup", participantId: "pa", kind: "pickup" },
        { id: "b:pickup", participantId: "pb", kind: "pickup" },
        { id: "c:pickup", participantId: "pc", kind: "pickup" },
      ],
      legMeters: [1000, 1000, 1000],
      doneStops,
      participants: [
        { id: "pd", userId: "d", isDriver: true },
        { id: "pa", userId: "a", isDriver: false },
        { id: "pb", userId: null, isDriver: false },
        { id: "pc", userId: null, isDriver: false },
      ],
    });
    const rest = { checkpoints: [{ id: "end", name: "End" }], legs: [500] };
    const { participants } = rerouteTrip(trip(1), rest, ["d", "a"]);
    expect(participants.deleteMany.id.in.sort()).toEqual(["pb", "pc"]);
    expect(participants.create).toEqual([]);
    // One picked up stays
    expect(
      rerouteTrip(trip(2), rest, ["d", "a"]).participants.deleteMany.id.in,
    ).toEqual(["pc"]);
  });

  test("deleted riders not yet picked up leave the trip when the route changes", async () => {
    const g = await exampleGroup();
    for (const u of [g.ben, g.cal]) {
      expect((await as(u).delete(`/api/users/${u.user.id}`)).status).toBe(204);
    }
    const res = await putRoute(
      g.dana,
      g.groupId,
      route([stop(`${g.dana.user.id}:dropoff`, "Home")], [8000]),
    );
    expect(res.status).toBe(200);
    expect(res.body.activeTrip.participants.map((p) => p.name)).toEqual([
      "Dana",
    ]);
    expect(
      await prisma.tripParticipant.count({ where: { tripId: g.trip.id } }),
    ).toBe(1);
    const finished = await finishExample(g);
    expect(finished.totalCents).toBe(120);
    expect(finished.participants.every((p) => p.share === null)).toBe(true);
  });

  test("a rider aboard from the start stays aboard through a new pickup", () => {
    const trip = {
      stops: [
        { id: "r:dropoff", participantId: "pr", kind: "dropoff" },
        { id: "d:dropoff", participantId: "pd", kind: "dropoff" },
      ],
      legMeters: [10000, 1000],
      doneStops: 0,
      participants: [
        { id: "pd", userId: "d", isDriver: true },
        { id: "pr", userId: "r", isDriver: false },
      ],
    };
    const data = rerouteTrip(
      trip,
      {
        checkpoints: [
          { id: "r:pickup", name: "R" },
          { id: "r:dropoff", name: "Airport" },
          { id: "d:dropoff", name: "Home" },
        ],
        legs: [500, 1000, 1000],
        drivenMeters: 9000,
      },
      ["d", "r"],
    );
    expect(data.stops[0]).toMatchObject({ participantId: null, kind: null });
    expect(data.stops[1]).toMatchObject({
      participantId: "pr",
      kind: "dropoff",
    });
    expect(data.legMeters).toEqual([9500, 1000, 1000]);
    expect(data.participants.create).toEqual([]);
    expect(data.participants.deleteMany.id.in).toEqual([]);
  });

  test("a rider without a pickup pays from the start, also after one is added", async () => {
    const dana = await createUser({ name: "Dana" });
    const ben = await createUser({ name: "Ben" });
    const groupId = await makeGroup(dana, ben);
    expect(
      (await as(dana).post(`/api/groups/${groupId}/become-driver`)).status,
    ).toBe(200);
    const benOff = stop(`${ben.user.id}:dropoff`, "Airport");
    const home = stop(`${dana.user.id}:dropoff`, "Home");
    expect(
      (await putRoute(dana, groupId, route([benOff, home], [10000, 1000])))
        .status,
    ).toBe(200);
    expect((await start(dana, groupId)).status).toBe(201);
    const res = await putRoute(dana, groupId, {
      ...route(
        [stop(`${ben.user.id}:pickup`, "Ben"), benOff, home],
        [500, 1000, 1000],
      ),
      drivenMeters: 9000,
    });
    expect(res.status).toBe(200);
    expect(res.body.activeTrip.stops[0]).toMatchObject({
      participantId: null,
      kind: null,
    });
    const finished = await finish(dana, groupId, fuel);
    // 142.5/2 + 15/2 cents
    expect(
      finished.body.participants.find((p) => p.name === "Ben").share
        .amountCents,
    ).toBe(78);
  });

  test("a rider who signs out before their pickup stays on the trip", async () => {
    const g = await exampleGroup();
    expect((await as(g.ben).post("/api/auth/signout")).status).toBe(200);
    const before = await prisma.trip.findFirst();
    const [benUp, ...rest] = exampleStops(g);
    const without = await putRoute(
      g.dana,
      g.groupId,
      route(rest, [6000, 10000, 12000, 8000]),
    );
    expect(without.status).toBe(409);
    expect(without.body.error).toMatch(/still to be picked up/);
    expect(await prisma.tripParticipant.count()).toBe(3);
    expect(await prisma.trip.findFirst()).toEqual(before);

    const all = route([benUp, ...rest], [4000, 6000, 10000, 12000, 8000]);
    expect((await putRoute(g.dana, g.groupId, all)).status).toBe(200);
    expect(await prisma.tripParticipant.count()).toBe(3);
  });

  test("refuses a route without the pickup of a rider still in the group", () => {
    const trip = {
      stops: [
        { id: "a:pickup", participantId: "pa", kind: "pickup" },
        { id: "a:dropoff", participantId: "pa", kind: "dropoff" },
      ],
      legMeters: [100, 200],
      doneStops: 0,
      participants: [
        { id: "pd", userId: "d", isDriver: true },
        { id: "pa", userId: "a" },
      ],
    };
    const rest = { checkpoints: [{ id: "a:dropoff", name: "A" }], legs: [300] };
    expect(() => rerouteTrip(trip, rest, ["d", "a"])).toThrow(
      /still to be picked up/,
    );
    // One who left the group leaves the trip
    const data = rerouteTrip(trip, rest, ["d"]);
    expect(data.stops[0]).toMatchObject({ participantId: null, kind: null });
    expect(data.participants.deleteMany.id.in).toEqual(["pa"]);
  });

  test("a rider who leaves after pickup is dropped off when the route changes", async () => {
    const g = await exampleGroup();
    await progress(g.dana, g.groupId, 1);
    await progress(g.dana, g.groupId, 2);
    expect(
      (await as(g.cal).post(`/api/groups/${g.groupId}/leave`)).status,
    ).toBe(200);
    const [, , , benOff, home] = exampleStops(g);
    const rest = {
      ...route([benOff, home], [12000, 8000]),
      drivenMeters: 3000,
    };
    const res = await putRoute(g.dana, g.groupId, rest);
    expect(res.status).toBe(200);
    const cal = g.participant(g.cal).id;
    expect(res.body.activeTrip.doneStops).toBe(3);
    expect(res.body.activeTrip.stops[2]).toMatchObject({
      participantId: cal,
      kind: "dropoff",
      name: null,
    });
    const row = await prisma.trip.findFirst();
    expect(row.legMeters).toEqual([4000, 6000, 0, 15000, 8000]);
    expect(row.totalMeters).toBe(33000);
    // He is dropped off once
    expect((await putRoute(g.dana, g.groupId, rest)).status).toBe(200);
    expect((await prisma.trip.findFirst()).stops).toHaveLength(5);

    const socket = await connect(g.cal);
    const told = next(socket, E.TRIP_FINISHED);
    const finished = await finishExample(g);
    await told;
    const share = (name) => finished.participants.find((p) => p.name === name);
    expect(share("Cal").share).toBeNull();
    expect(share("Ben").share.amountCents).toBe(157);
    expect(finished.totalCents).toBe(495);
    expect(finished.driverCents).toBe(338);
    expect(finished.legs[3].aboard).not.toContain(cal);
    expect(finished.legs[4].aboard).not.toContain(cal);
    expect((await getTrip(g.cal, finished.id)).status).toBe(200);
  });

  test("a rider who has left is dropped off where the trip already is", () => {
    const at = { latitude: 2, longitude: 2 };
    const trip = {
      stops: [
        { id: "c:pickup", participantId: "pc", kind: "pickup", location: {} },
        { id: "a:pickup", participantId: "pa", kind: "pickup", location: at },
        { id: "c:dropoff", participantId: "pc", kind: "dropoff" },
        { id: "a:dropoff", participantId: "pa", kind: "dropoff" },
        { id: "d:dropoff", participantId: "pd", kind: "dropoff" },
      ],
      legMeters: [100, 200, 300, 400, 500],
      doneStops: 2,
      participants: [
        { id: "pd", userId: "d", isDriver: true },
        { id: "pc", userId: "c", isDriver: false },
        { id: "pa", userId: "a", isDriver: false },
      ],
    };
    const rest = {
      checkpoints: [
        { id: "a:dropoff", name: "A" },
        { id: "d:dropoff", name: "D" },
      ],
      legs: [300, 500],
      drivenMeters: 50,
    };
    const data = rerouteTrip(trip, rest, ["d", "a"]);
    expect(data.stops[2]).toEqual({
      id: expect.any(String),
      participantId: "pc",
      kind: "dropoff",
      name: null,
      location: at,
    });
    expect(data.legMeters).toEqual([100, 200, 0, 350, 500]);
    expect(data.doneStops).toBe(3);
    expect(data.participants.deleteMany.id.in).toEqual([]);
    const { legs } = splitFare({
      ...data,
      driverId: "pd",
      riderIds: ["pc", "pa"],
      gasPrice: 1,
      fuelEfficiency: 10,
    });
    expect(legs[1].aboard).toContain("pc");
    expect(legs[3].aboard).not.toContain("pc");
    expect(legs[4].aboard).not.toContain("pc");

    // A member left out of the route still rides to the end
    const stays = rerouteTrip(trip, rest, ["d", "a", "c"]);
    expect(stays.stops).toHaveLength(4);
    expect(stays.doneStops).toBe(2);
  });
});

describe("cancelling", () => {
  test("the driver can cancel the trip, which deletes it", async () => {
    const g = await exampleGroup();
    const socket = await connect(g.cal);
    const cancelled = next(socket, E.TRIP_CANCELLED);

    expect((await as(g.ben).delete(tripUrl(g.groupId))).status).toBe(403);
    const outsider = await createUser();
    expect((await as(outsider).delete(tripUrl(g.groupId))).status).toBe(404);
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
  test("only the trip's participants are told to see what they owe", async () => {
    const g = await exampleGroup();
    const late = await createUser();
    await as(late).post(`/api/groups/${await joinCodeOf(g.groupId)}/join`);
    const lateEvents = record(await connect(late));
    const benEvents = record(await connect(g.ben));
    await finishExample(g);
    await settle();
    const finished = (events) =>
      events.filter((e) => e.event === E.TRIP_FINISHED).map((e) => e.payload);
    expect(finished(lateEvents)).toEqual([
      { tripId: g.trip.id, onTrip: false, message: "The trip is over." },
    ]);
    expect(finished(benEvents)).toEqual([
      {
        tripId: g.trip.id,
        onTrip: true,
        message: expect.stringMatching(/owe/),
      },
    ]);
  });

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
    expect((await preview(g.ben, g.groupId, fuel)).status).toBe(403);
    expect((await finish(g.ben, g.groupId, fuel)).status).toBe(403);
    // Outsiders cannot tell the group from one that does not exist, with a
    // trip in progress or without
    const idle = await exampleGroup({ startTrip: false });
    for (const groupId of [g.groupId, idle.groupId, "NOPE-NOPE"]) {
      expect((await preview(outsider, groupId, fuel)).status).toBe(404);
      expect((await finish(outsider, groupId, fuel)).status).toBe(404);
    }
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
    // Cal is no longer a member, but the trip still names him, and the
    // route, which is what is left of the trip, keeps his stops
    const group = await as(g.ben).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip.participants.map((p) => p.name)).toContain(
      "Cal",
    );
    expect(group.body.route.checkpoints).toHaveLength(5);
    const socket = await connect(g.cal);
    const finished = next(socket, E.TRIP_FINISHED);

    const trip = await finishExample(g);
    expect(await finished).toMatchObject({ tripId: trip.id, onTrip: true });
    expect(trip.participants.find((p) => p.name === "Cal").share).toEqual({
      amountCents: 50,
      status: "unpaid",
    });
    expect((await getTrip(g.cal, trip.id)).status).toBe(200);
  });

  const stopsInProgress = async () =>
    (await prisma.trip.findFirst({ where: { status: "in_progress" } })).stops;
  const located = (stops, u) =>
    stops
      .filter((s) => s.id.startsWith(`${u.user.id}:`))
      .map((s) => "location" in s);

  test.each([
    ["leaves", (g) => as(g.cal).post(`/api/groups/${g.groupId}/leave`)],
    [
      "deletes the account",
      (g) => as(g.cal).delete(`/api/users/${g.cal.user.id}`),
    ],
  ])(
    "a rider who %s during the trip takes their stops' locations along",
    async (_, go) => {
      const g = await exampleGroup();
      expect((await go(g)).status).toBeLessThan(300);
      const stops = await stopsInProgress();
      expect(located(stops, g.cal)).toEqual([false, false]);
      expect(located(stops, g.ben)).toEqual([true, true]);
      expect(located(stops, g.dana)).toEqual([true]);
      const trip = await finishExample(g);
      expect(
        trip.participants.find((p) => p.userId === null || p.name === "Cal")
          .share,
      ).toEqual({ amountCents: 50, status: "unpaid" });
    },
  );

  test("riders who leave one after the other both take their locations along", async () => {
    const g = await exampleGroup();
    for (const u of [g.cal, g.ben]) {
      expect((await as(u).post(`/api/groups/${g.groupId}/leave`)).status).toBe(
        200,
      );
    }
    const stops = await stopsInProgress();
    expect(located(stops, g.cal)).toEqual([false, false]);
    expect(located(stops, g.ben)).toEqual([false, false]);
    expect(located(stops, g.dana)).toEqual([true]);
  });

  test("a newcomer learns no location of a stop done by a rider who left", async () => {
    const g = await exampleGroup();
    await as(g.dana).put(tripUrl(g.groupId, "progress")).send({ doneStops: 1 });
    expect(
      (await as(g.ben).post(`/api/groups/${g.groupId}/leave`)).status,
    ).toBe(200);
    const eve = await createUser();
    const joined = await as(eve).post(
      `/api/groups/${await joinCodeOf(g.groupId)}/join`,
    );
    expect(joined.status).toBe(200);
    expect(JSON.stringify(joined.body.activeTrip)).not.toMatch(/latitude/);
    const group = await as(g.cal).get(`/api/groups/${g.groupId}`);
    expect(JSON.stringify(group.body.activeTrip)).not.toMatch(/latitude/);
  });

  test("the driver no longer measures from a stop of a rider who left", async () => {
    const g = await exampleGroup();
    for (const doneStops of [1, 2]) {
      await as(g.dana).put(tripUrl(g.groupId, "progress")).send({ doneStops });
    }
    expect(
      (await as(g.cal).post(`/api/groups/${g.groupId}/leave`)).status,
    ).toBe(200);
    const group = await as(g.dana).get(`/api/groups/${g.groupId}`);
    expect(group.body.activeTrip.resumeFrom).toBeNull();
  });

  test("a new route brings back no location of a rider who left", async () => {
    const g = await exampleGroup();
    expect(
      (await as(g.cal).post(`/api/groups/${g.groupId}/leave`)).status,
    ).toBe(200);
    const rest = route(
      [
        stop(`${g.ben.user.id}:pickup`, "Ben"),
        stop(`${g.cal.user.id}:dropoff`, "Union Station"),
        stop(`${g.ben.user.id}:dropoff`, "Airport"),
        stop(`${g.dana.user.id}:dropoff`, "Home"),
      ],
      [4000, 16000, 12000, 8000],
    );
    expect((await putRoute(g.dana, g.groupId, rest)).status).toBe(200);
    const stops = await stopsInProgress();
    expect(located(stops, g.cal)).toEqual([false]);
    expect(located(stops, g.ben)).toEqual([true, true]);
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
  // The example trip, finished, with what each of its people hear of shares
  const finishedExample = async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g);
    const events = {};
    for (const name of ["dana", "ben", "cal"]) {
      events[name] = record(await connect(g[name]));
    }
    const expectStatus = async (u, participant, status, code) => {
      const res = await setShare(u, trip.id, participant.id, status);
      expect(res.status).toBe(code);
      return res;
    };
    return { ...g, trip, events, expectStatus };
  };
  const shareEvents = (events) =>
    events
      .filter((e) => e.event === E.SHARE_UPDATED)
      .map((e) => [e.payload.share.name, e.payload.share.share.status]);

  test("the driver confirms a share straight from unpaid and may undo it", async () => {
    const g = await finishedExample();
    const ben = g.participant(g.ben);
    const confirmed = await g.expectStatus(g.dana, ben, "confirmed", 200);
    expect(confirmed.body).toMatchObject({
      id: ben.id,
      name: "Ben",
      share: { amountCents: 185, status: "confirmed" },
    });
    // The rider can no longer change it; the driver can undo it
    await g.expectStatus(g.ben, ben, "unpaid", 403);
    await g.expectStatus(g.ben, ben, "marked_paid", 409);
    await g.expectStatus(g.dana, ben, "confirmed", 409);
    await g.expectStatus(g.dana, ben, "unpaid", 200);
    await g.expectStatus(g.ben, ben, "marked_paid", 200);

    await settle();
    // Ben and Dana hear of every change to Ben's share, with the trip's date
    // for a notice; Cal hears nothing
    const changes = [
      ["Ben", "confirmed"],
      ["Ben", "unpaid"],
      ["Ben", "marked_paid"],
    ];
    expect(shareEvents(g.events.ben)).toEqual(changes);
    expect(shareEvents(g.events.dana)).toEqual(changes);
    expect(g.events.dana[0].payload).toEqual({
      tripId: g.trip.id,
      finishedAt: g.trip.finishedAt,
      share: confirmed.body,
    });
    expect(g.events.cal).toEqual([]);
  });

  test("the rider's mark is optional: undone by them, declined or confirmed by the driver", async () => {
    const g = await finishedExample();
    const ben = g.participant(g.ben);
    await g.expectStatus(g.ben, ben, "marked_paid", 200);
    await g.expectStatus(g.ben, ben, "unpaid", 200);
    await g.expectStatus(g.ben, ben, "marked_paid", 200);
    // Only the rider marks; only the driver confirms
    await g.expectStatus(g.dana, ben, "marked_paid", 409);
    await g.expectStatus(g.ben, ben, "confirmed", 403);
    await g.expectStatus(g.dana, ben, "unpaid", 200);
    await g.expectStatus(g.ben, ben, "confirmed", 403);
    await g.expectStatus(g.dana, ben, "marked_paid", 403);
    await g.expectStatus(g.ben, ben, "marked_paid", 200);
    await g.expectStatus(g.dana, ben, "confirmed", 200);
    // Somebody else's share is not there for a rider
    const cal = g.participant(g.cal);
    for (const status of ["unpaid", "marked_paid", "confirmed"]) {
      await g.expectStatus(g.cal, ben, status, 404);
      await g.expectStatus(g.ben, cal, status, 404);
    }
    // The driver has no share
    await g.expectStatus(g.dana, g.participant(g.dana), "confirmed", 404);
    await g.expectStatus(g.cal, cal, "paid", 400);
  });

  test("the driver can settle a deleted rider's share", async () => {
    const g = await finishedExample();
    const ben = g.participant(g.ben);
    expect((await as(g.ben).delete(`/api/users/${g.ben.user.id}`)).status).toBe(
      204,
    );
    const res = await g.expectStatus(g.dana, ben, "confirmed", 200);
    expect(res.body).toMatchObject({
      userId: null,
      name: "Deleted user",
      share: { amountCents: 185, status: "confirmed" },
    });
    await g.expectStatus(g.dana, ben, "unpaid", 200);
    await settle();
    expect(shareEvents(g.events.dana)).toEqual([
      ["Deleted user", "confirmed"],
      ["Deleted user", "unpaid"],
    ]);
  });

  test("the driver's confirm and the rider's undo at once: one applies", async () => {
    const g = await finishedExample();
    const ben = g.participant(g.ben);
    await g.expectStatus(g.ben, ben, "marked_paid", 200);
    await settle();
    g.events.dana.length = 0;
    // Both requests have read the share as marked paid when they line up
    // behind the lock this transaction holds on its row
    let changes;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM "TripParticipant" WHERE id = ${ben.id} FOR UPDATE`;
      changes = Promise.all([
        setShare(g.dana, g.trip.id, ben.id, "confirmed"),
        setShare(g.ben, g.trip.id, ben.id, "unpaid"),
      ]);
      for (let waiting = 0, tries = 0; waiting < 2 && tries < 50; tries++) {
        await settle();
        [{ waiting }] = await tx.$queryRaw`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      }
    });
    const results = await changes;
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200).body;
    expect((await getTrip(g.ben, g.trip.id)).body.participants[1]).toEqual(
      winner,
    );
    await settle();
    expect(shareEvents(g.events.dana)).toEqual([["Ben", winner.share.status]]);
  });

  test("outsiders can neither read a trip nor touch its shares", async () => {
    const g = await exampleGroup();
    const trip = await finishExample(g);
    const outsider = await createUser();
    expect((await getTrip(outsider, trip.id)).status).toBe(403);
    expect((await getTrip(outsider, "no-such-trip")).status).toBe(404);
    for (const status of ["unpaid", "marked_paid", "confirmed"]) {
      expect(
        (await setShare(outsider, trip.id, g.participant(g.ben).id, status))
          .status,
      ).toBe(404);
    }
    expect((await getTrip(g.ben, trip.id)).body.participants[1].share).toEqual({
      amountCents: 185,
      status: "unpaid",
    });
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
