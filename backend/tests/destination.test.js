import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import { connectSocket, createUser, startServer } from "./helpers.js";

let srv;
const open = [];
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => open.splice(0).forEach((s) => s.close()));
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

const next = (socket, event) =>
  new Promise((resolve) => socket.once(event, resolve));

const cnTower = {
  name: "CN Tower",
  address: "290 Bremner Blvd, Toronto, Ontario M5V 3L9, Canada",
  location: { latitude: 43.6426, longitude: -79.3871 },
};
const unionStation = {
  name: "Union Station",
  address: "65 Front St W, Toronto, Ontario M5J 1E6, Canada",
  location: { latitude: 43.6453, longitude: -79.3806 },
};

const at = (latitude, longitude) => ({
  ...cnTower,
  location: { latitude, longitude },
});

const setDestination = (u, place) =>
  as(u.token).patch(`/api/users/${u.user.id}/destination`).send(place);
const clearDestination = (u) =>
  as(u.token).delete(`/api/users/${u.user.id}/destination`);

const makeGroup = async (owner, ...members) => {
  const res = await as(owner.token).post("/api/groups");
  expect(res.status).toBe(201);
  for (const m of members) {
    const join = await as(m.token).post(`/api/groups/${res.body.id}/join`);
    expect(join.status).toBe(200);
  }
  return res.body.id;
};

const membersOf = async (u, groupId) =>
  (await as(u.token).get(`/api/groups/${groupId}`)).body.members;

describe("setting a destination", () => {
  test("stores a Place that the group reads back", async () => {
    const a = await createUser();
    const groupId = await makeGroup(a);

    const res = await setDestination(a, cnTower);
    expect(res.status).toBe(200);
    expect(res.body.destination).toMatchObject(cnTower);

    const [member] = await membersOf(a, groupId);
    expect(member.destination).toMatchObject(cnTower);
    expect(await prisma.place.count()).toBe(1);
  });

  test("replaces the previous Place instead of leaving it behind", async () => {
    const a = await createUser();
    const first = await setDestination(a, cnTower);
    const second = await setDestination(a, unionStation);
    expect(second.status).toBe(200);
    expect(second.body.destination).toMatchObject(unionStation);

    const places = await prisma.place.findMany();
    expect(places).toHaveLength(1);
    expect(places[0].id).not.toBe(first.body.destination.id);
  });

  test("trims the name and address", async () => {
    const a = await createUser();
    const res = await setDestination(a, {
      ...cnTower,
      name: "  CN Tower ",
      address: ` ${cnTower.address}  `,
    });
    expect(res.status).toBe(200);
    expect(res.body.destination).toMatchObject(cnTower);
  });

  test.each([
    ["no name", { ...cnTower, name: undefined }],
    ["a blank name", { ...cnTower, name: "   " }],
    ["a 201 character name", { ...cnTower, name: "x".repeat(201) }],
    ["a non-string name", { ...cnTower, name: 5 }],
    ["no address", { ...cnTower, address: undefined }],
    ["a 501 character address", { ...cnTower, address: "x".repeat(501) }],
    ["no location", { ...cnTower, location: undefined }],
    ["a null location", { ...cnTower, location: null }],
    ["latitude above 90", at(91, 0)],
    ["longitude below -180", at(0, -181)],
    ["a string latitude", at("43", 0)],
    ["a missing longitude", at(43, undefined)],
  ])("rejects %s with 400 and writes nothing", async (_, body) => {
    const a = await createUser();
    const res = await setDestination(a, body);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
    expect(await prisma.place.count()).toBe(0);
  });

  test("a failed request does not block the next one", async () => {
    const a = await createUser();
    expect((await setDestination(a, {})).status).toBe(400);
    expect((await setDestination(a, cnTower)).status).toBe(200);
  });

  test("concurrent requests leave exactly one Place and never fail", async () => {
    const a = await createUser();
    for (let round = 0; round < 3; round++) {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => setDestination(a, cnTower)),
      );
      // Requests that lose the lock get 403; none may hit a 500
      expect(results.map((r) => r.status)).not.toContain(500);
      expect(await prisma.place.count()).toBe(1);
    }
  });

  test("cannot set another user's destination", async () => {
    const a = await createUser();
    const b = await createUser();
    const res = await as(a.token)
      .patch(`/api/users/${b.user.id}/destination`)
      .send(cnTower);
    expect(res.status).toBe(403);
    expect(await prisma.place.count()).toBe(0);
  });
});

describe("clearing a destination", () => {
  test("unlinks and deletes the Place", async () => {
    const a = await createUser();
    await setDestination(a, cnTower);

    const res = await clearDestination(a);
    expect(res.status).toBe(200);
    expect(res.body.destination).toBeNull();
    expect(await prisma.place.count()).toBe(0);
  });

  test("succeeds when there is no destination", async () => {
    const a = await createUser();
    const res = await clearDestination(a);
    expect(res.status).toBe(200);
    expect(res.body.destination).toBeNull();
  });

  test("cannot clear another user's destination", async () => {
    const a = await createUser();
    const b = await createUser();
    await setDestination(b, cnTower);
    const res = await as(a.token).delete(`/api/users/${b.user.id}/destination`);
    expect(res.status).toBe(403);
    expect(await prisma.place.count()).toBe(1);
  });
});

describe("old write paths", () => {
  test("position?field=destination is rejected", async () => {
    const a = await createUser();
    const res = await as(a.token)
      .patch(`/api/users/${a.user.id}/position?field=destination`)
      .send({ latitude: 43.6, longitude: -79.4 });
    expect(res.status).toBe(400);
  });

  test("status no longer takes a destination", async () => {
    const a = await createUser();
    const status = () =>
      as(a.token)
        .patch(`/api/users/${a.user.id}/status`)
        .send({ destination: cnTower.location });
    expect((await status()).status).toBe(400);
    // The rejected request released its lock, so a retry is not 403
    expect((await status()).status).toBe(400);
    expect(await prisma.place.count()).toBe(0);
  });
});

test("deleting the account deletes its destination Place", async () => {
  const a = await createUser();
  await setDestination(a, cnTower);
  expect((await as(a.token).delete(`/api/users/${a.user.id}`)).status).toBe(
    204,
  );
  expect(await prisma.place.count()).toBe(0);
});

describe("broadcast", () => {
  test("other members receive the new and the cleared destination", async () => {
    const a = await createUser({ name: "A" });
    const b = await createUser({ name: "B" });
    await makeGroup(a, b);
    const socket = await connectSocket(srv, b.token);
    open.push(socket);

    let update = next(socket, E.MEMBER_UPDATED);
    expect((await setDestination(a, cnTower)).status).toBe(200);
    let payload = await update;
    expect(payload.updateType).toBe("destinationUpdate");
    expect(payload.user.id).toBe(a.user.id);
    expect(payload.user.destination).toMatchObject(cnTower);

    update = next(socket, E.MEMBER_UPDATED);
    expect((await clearDestination(a)).status).toBe(200);
    payload = await update;
    expect(payload.updateType).toBe("destinationUpdate");
    expect(payload.user.destination).toBeNull();
  });
});
