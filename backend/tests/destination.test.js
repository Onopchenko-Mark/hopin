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
import { SocketEvents as E } from "../lib/socket-events.js";
import { connectSocket, createUser, startServer } from "./helpers.js";

let srv;
const open = [];
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => {
  open.splice(0).forEach((s) => s.close());
  vi.restoreAllMocks();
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
    const join = await as(m.token).post(
      `/api/groups/${res.body.joinCode}/join`,
    );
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
    await makeGroup(a);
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
    await makeGroup(a);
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
    await makeGroup(a);
    expect((await setDestination(a, {})).status).toBe(400);
    expect((await setDestination(a, cnTower)).status).toBe(200);
  });

  test("concurrent requests leave exactly one Place and never fail", async () => {
    const a = await createUser();
    await makeGroup(a);
    for (let round = 0; round < 3; round++) {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => setDestination(a, cnTower)),
      );
      // The row lock queues them, so every one succeeds
      expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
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

describe("outside a group", () => {
  test("setting a destination is refused", async () => {
    const a = await createUser();
    const res = await setDestination(a, cnTower);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: "Join a group before setting a destination",
    });
    expect(await prisma.place.count()).toBe(0);
  });

  test("a destination that arrives after leaving is not kept", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const socket = await connectSocket(srv, a.token);
    open.push(socket);
    const updates = [];
    socket.on(E.MEMBER_UPDATED, (payload) => updates.push(payload));
    const left = await as(b.token).post(`/api/groups/${groupId}/leave`);
    expect(left.status).toBe(200);

    expect((await setDestination(b, cnTower)).status).toBe(409);
    expect(
      (await prisma.user.findUnique({ where: { id: b.user.id } }))
        .destinationId,
    ).toBeNull();
    expect(await prisma.place.count()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(updates).toEqual([]);
  });
});

describe("clearing a destination", () => {
  test("unlinks and deletes the Place", async () => {
    const a = await createUser();
    await makeGroup(a);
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
    await makeGroup(b);
    await setDestination(b, cnTower);
    const res = await as(a.token).delete(`/api/users/${b.user.id}/destination`);
    expect(res.status).toBe(403);
    expect(await prisma.place.count()).toBe(1);
  });
});

describe("an account deleted mid-request", () => {
  // The user row goes after the token was checked, before the handler locks it
  const deleteFirst = (u) => {
    const real = prisma.$transaction.bind(prisma);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn) => {
      await prisma.user.delete({ where: { id: u.user.id } });
      return real(fn);
    });
  };

  test("setting a destination is a 404", async () => {
    const a = await createUser();
    await makeGroup(a);
    deleteFirst(a);
    const res = await setDestination(a, cnTower);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "User not found" });
    expect(await prisma.place.count()).toBe(0);
  });

  test("clearing a destination is a 404", async () => {
    const a = await createUser();
    await makeGroup(a);
    expect((await setDestination(a, cnTower)).status).toBe(200);
    deleteFirst(a);
    const res = await clearDestination(a);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "User not found" });
  });
});

describe("old write paths", () => {
  // Clients from before the query was dropped still send it
  test.each(["location", "destination"])(
    "position?field=%s only ever writes the position",
    async (field) => {
      const a = await createUser();
      await makeGroup(a);
      const res = await as(a.token)
        .patch(`/api/users/${a.user.id}/position?field=${field}`)
        .send({ latitude: 43.6, longitude: -79.4 });
      expect(res.status).toBe(200);
      expect(res.body.location).toEqual({ latitude: 43.6, longitude: -79.4 });
      expect(res.body.destination).toBeNull();
      expect(await prisma.place.count()).toBe(0);
    },
  );
});

test("deleting the account deletes its destination Place", async () => {
  const a = await createUser();
  await makeGroup(a);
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
    expect(Object.keys(payload.user).sort()).toEqual(["destination", "id"]);

    update = next(socket, E.MEMBER_UPDATED);
    expect((await clearDestination(a)).status).toBe(200);
    payload = await update;
    expect(payload.updateType).toBe("destinationUpdate");
    expect(payload.user.destination).toBeNull();
  });

  test("a later move does not send the destination back", async () => {
    const a = await createUser();
    const b = await createUser();
    await makeGroup(a, b);
    const socket = await connectSocket(srv, b.token);
    open.push(socket);
    expect((await setDestination(a, cnTower)).status).toBe(200);

    const update = next(socket, E.MEMBER_UPDATED);
    const moved = await as(a.token)
      .patch(`/api/users/${a.user.id}/position`)
      .send({ latitude: 43.66, longitude: -79.39 });
    expect(moved.status).toBe(200);
    const payload = await update;
    expect(payload.updateType).toBe("locationUpdate");
    expect(Object.keys(payload.user).sort()).toEqual(["id", "location"]);
  });
});
