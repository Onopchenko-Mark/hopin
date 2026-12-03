import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import { signJWT } from "../utils/jwt.js";
import {
  connectSocket,
  createUser,
  startServer,
  joinCodeOf,
} from "./helpers.js";

// A user's last position is kept only while it can still be current: leaving
// the group or signing out forgets it.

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

const users = (n) => Promise.all(Array.from({ length: n }, () => createUser()));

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

const share = async (...us) => {
  for (const u of us) {
    const res = await as(u)
      .patch(`/api/users/${u.user.id}/position?field=location`)
      .send({ latitude: 43.66, longitude: -79.39 });
    expect(res.status).toBe(200);
  }
};

const locationOf = async (u) =>
  (await prisma.user.findUnique({ where: { id: u.user.id } })).location;

const leave = (u, groupId, body) =>
  as(u).post(`/api/groups/${groupId}/leave`).send(body);

describe("leaving a group forgets the position", () => {
  // [description, leave, who is removed, who stays]
  test.each([
    ["a member leaves", (g, [, b]) => leave(b, g), [1], [0, 2]],
    [
      "the owner hands the group on",
      (g, [a, , c]) =>
        leave(a, g, { action: "transfer", newOwnerId: c.user.id }),
      [0],
      [1, 2],
    ],
    [
      "the owner deletes the group",
      (g, [a]) => leave(a, g, { action: "delete" }),
      [0, 1, 2],
      [],
    ],
  ])("%s", async (_, act, removed, stayed) => {
    const all = await users(3);
    const groupId = await makeGroup(...all);
    await share(...all);

    expect((await act(groupId, all)).status).toBe(200);
    for (const i of removed) expect(await locationOf(all[i])).toBeNull();
    for (const i of stayed) expect(await locationOf(all[i])).not.toBeNull();
  });

  test("the last member leaves", async () => {
    const [a] = await users(1);
    const groupId = await makeGroup(a);
    await share(a);
    const res = await leave(a, groupId);
    expect(res.body.groupDeleted).toBe(true);
    expect(await locationOf(a)).toBeNull();
  });

  test("the next group does not see where the user was", async () => {
    const [a, b, c] = await users(3);
    const first = await makeGroup(a, b);
    await share(b);
    expect((await leave(b, first)).status).toBe(200);

    const second = (await as(c).post("/api/groups")).body.id;
    const announced = next(await connect(c), E.NEW_MEMBER);
    const join = await as(b).post(
      `/api/groups/${await joinCodeOf(second)}/join`,
    );
    const seen = join.body.members.find((m) => m.id === b.user.id);
    expect(seen.location).toBeNull();
    expect((await announced).user.location).toBeNull();
  });
});

describe("signing out forgets the position", () => {
  test("the group is told and the token still ends", async () => {
    const [a, b] = await users(2);
    await makeGroup(a, b);
    await share(b);
    const updated = next(await connect(a), E.MEMBER_UPDATED);

    expect((await as(b).post("/api/auth/signout")).status).toBe(200);
    expect(await locationOf(b)).toBeNull();
    // The shape of every member update, so the map drops the marker
    expect(await updated).toMatchObject({
      user: { id: b.user.id, location: null },
      updateType: "locationUpdate",
    });
    expect(Object.keys((await updated).user).sort()).toEqual([
      "id",
      "location",
    ]);
    expect((await as(b).post("/api/auth/validate-token")).status).toBe(401);
  });

  // Signing out on a laptop must not hide the phone that is still sharing
  test("another session of the user is asked to send its position again", async () => {
    const [a, b] = await users(2);
    await makeGroup(a, b);
    await share(b);
    const phone = {
      user: b.user,
      token: await signJWT(b.user.id, b.user.email),
    };
    const laptopSocket = await connect(b);
    const phoneSocket = await connect(phone);
    const laptopGot = [];
    laptopSocket.onAny((event) => laptopGot.push(event));
    const asked = next(phoneSocket, E.RESEND_LOCATION);

    expect((await as(b).post("/api/auth/signout")).status).toBe(200);
    await asked;
    expect(laptopGot).not.toContain(E.RESEND_LOCATION);
    expect(await locationOf(b)).toBeNull();

    const updated = next(await connect(a), E.MEMBER_UPDATED);
    await share(phone);
    expect((await updated).user.location).not.toBeNull();
    expect(await locationOf(b)).not.toBeNull();
  });
});

test("a position that arrives after leaving is not kept", async () => {
  const [a, b] = await users(2);
  const groupId = await makeGroup(a, b);
  expect((await leave(b, groupId)).status).toBe(200);
  const events = [];
  (await connect(a)).onAny((event) => events.push(event));

  const res = await as(b)
    .patch(`/api/users/${b.user.id}/position?field=location`)
    .send({ latitude: 43.66, longitude: -79.39 });
  expect(res.status).toBe(200);
  expect(res.body.location).toBeNull();
  expect(await locationOf(b)).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(events).not.toContain(E.MEMBER_UPDATED);
});
