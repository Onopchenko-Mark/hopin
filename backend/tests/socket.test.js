import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import redisClient from "../lib/redis.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import {
  HEADING_INTERVAL_MS,
  MAX_SOCKETS_PER_USER,
  syncGroupRoom,
} from "../lib/socket.js";
import { prisma } from "../lib/prisma.js";
import { logger } from "../lib/logger.js";
import { signJWT } from "../utils/jwt.js";
import {
  TEST_PASSWORD,
  connectSocket,
  createUser,
  failTokenLookups,
  startServer,
  joinCodeOf,
} from "./helpers.js";

let srv;
const open = [];
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => {
  vi.restoreAllMocks();
  open.splice(0).forEach((s) => s.close());
});
afterAll(() => srv.close());

const connect = async (token) => {
  const socket = await connectSocket(srv, token);
  open.push(socket);
  return socket;
};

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

// Every event a socket receives, in order
const record = (socket) => {
  const events = [];
  socket.onAny((event, payload) => events.push({ event, payload }));
  return events;
};
const next = (socket, event) =>
  new Promise((resolve) => socket.once(event, resolve));
// Lets any broadcast still in flight arrive before asserting that none did
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
const roomsOf = (socket) => srv.io.sockets.sockets.get(socket.id).rooms;

const move = async ({ user, token }, latitude = 43.66, longitude = -79.39) => {
  const res = await as(token)
    .patch(`/api/users/${user.id}/position?field=location`)
    .send({ latitude, longitude });
  expect(res.status).toBe(200);
};

// Owner creates a group and every member joins it over REST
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

describe("handshake", () => {
  test("joins the user room and the group the database says", async () => {
    const a = await createUser();
    const groupId = await makeGroup(a);
    const socket = await connect(a.token);
    expect(roomsOf(socket)).toEqual(
      new Set([socket.id, `user:${a.user.id}`, groupId]),
    );
  });

  test("rejects a signed-out token", async () => {
    const a = await createUser();
    expect((await as(a.token).post("/api/auth/signout")).status).toBe(200);
    await expect(connect(a.token)).rejects.toThrow("Authentication error");
  });

  test("rejects a refresh-type token even if its jti is stored", async () => {
    const { user } = await createUser();
    const jti = randomUUID();
    await redisClient.set(`jti:${jti}`, user.id);
    const token = jwt.sign(
      { id: user.id, email: user.email, type: "refresh", jti },
      process.env.JWT_SECRET,
      { expiresIn: "7d" },
    );
    await expect(connect(token)).rejects.toThrow("Authentication error");
  });

  test("an outage is refused as a server error, not an authentication one", async () => {
    const a = await createUser();
    failTokenLookups();
    await expect(connect(a.token)).rejects.toThrow("Server error");
    await expect(connect("not-a-jwt")).rejects.toThrow("Authentication error");
  });

  test("rejects a validly signed token that was never issued", async () => {
    const { user } = await createUser();
    const token = jwt.sign(
      { id: user.id, email: user.email, type: "access", jti: randomUUID() },
      process.env.JWT_SECRET,
      { expiresIn: "1h" },
    );
    await expect(connect(token)).rejects.toThrow("Authentication error");
  });

  test("deleting the account closes its sockets and rejects its token", async () => {
    const a = await createUser();
    const socket = await connect(a.token);
    const got = record(socket);
    const closed = next(socket, "disconnect");
    expect((await as(a.token).delete(`/api/users/${a.user.id}`)).status).toBe(
      204,
    );
    expect(await closed).toBe("io server disconnect");
    // Not a sign-out: the client says the session ended
    expect(got.map((e) => e.event)).not.toContain(E.SIGNED_OUT);
    await expect(connect(a.token)).rejects.toThrow("Authentication error");
    // The server is still up
    const b = await createUser();
    expect((await connect(b.token)).connected).toBe(true);
  });

  test("signing out closes the sockets of that token only", async () => {
    const a = await createUser();
    const otherSession = await signJWT(a.user.id, a.user.email);
    const signedOut = await connect(a.token);
    const kept = await connect(otherSession);
    const keptGot = record(kept);
    // The other tabs on that token learn it was a sign-out before they close
    let told = false;
    signedOut.on(E.SIGNED_OUT, () => (told = true));
    const closed = next(signedOut, "disconnect").then((reason) => {
      expect(told).toBe(true);
      return reason;
    });
    expect((await as(a.token).post("/api/auth/signout")).status).toBe(200);
    expect(await closed).toBe("io server disconnect");
    await settle();
    expect(kept.connected).toBe(true);
    expect(keptGot.map((e) => e.event)).not.toContain(E.SIGNED_OUT);
  });

  // Signin does not trust a token it is sent, so the header ends nothing
  test("signing in again leaves the other sessions connected", async () => {
    const a = await createUser();
    const socket = await connect(a.token);
    const got = record(socket);
    const res = await as(a.token)
      .post("/api/auth/signin")
      .send({ email: a.user.email, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    await settle();
    expect(socket.connected).toBe(true);
    expect(got.map((e) => e.event)).not.toContain(E.SIGNED_OUT);
    await connect(a.token);
  });
});

describe("payloads", () => {
  test("empty or malformed payloads do not crash the server", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const driver = await as(a.token).post(
      `/api/groups/${groupId}/become-driver`,
    );
    expect(driver.status).toBe(200);
    const socket = await connect(a.token);
    const watcher = await connect(b.token);
    const got = record(watcher);

    for (const payload of [
      undefined,
      null,
      42,
      "north",
      [],
      {},
      { heading: "90" },
      { heading: null },
      { heading: { $gt: 0 } },
    ]) {
      socket.emit(E.UPDATE_HEADING, payload);
    }
    socket.emit(E.UPDATE_HEADING);
    // The removed client-driven join is ignored, with or without a payload
    socket.emit("join_room");
    socket.emit("join_room", { groupId });
    await settle();

    expect(got).toEqual([]);
    expect(socket.connected).toBe(true);
    expect((await connect(b.token)).connected).toBe(true);
  });
});

describe("group rooms", () => {
  test("an outsider receives nothing from a group", async () => {
    const a = await createUser();
    const b = await createUser();
    const outsider = await createUser();
    const groupId = await makeGroup(a, b);
    const member = await connect(b.token);
    const delivered = record(member);
    const spy = await connect(outsider.token);
    const leaked = record(spy);

    // The old way in: ask to join the room by its code
    spy.emit("join_room", { groupId });
    await settle();
    expect(roomsOf(spy)).not.toContain(groupId);

    await move(a);
    const driver = await as(b.token).post(
      `/api/groups/${groupId}/become-driver`,
    );
    expect(driver.status).toBe(200);
    const route = await as(b.token).put(`/api/groups/${groupId}/route`).send({
      geometry: "??_ibE_ibE",
      distance: 1,
      duration: 1,
      legs: [],
      checkpoints: [],
    });
    expect(route.status).toBe(200);
    await settle();
    expect(delivered.map((e) => e.event)).toEqual([
      E.MEMBER_UPDATED,
      E.DRIVER_CHANGED,
      E.ROUTE_UPDATED,
    ]);
    expect(leaked).toEqual([]);
  });

  test("a member update reaches the other members", async () => {
    const a = await createUser({ name: "Alice" });
    const b = await createUser();
    await makeGroup(a, b);
    const member = await connect(b.token);

    const updated = next(member, E.MEMBER_UPDATED);
    await move(a, 43.7, -79.4);
    // Only what changed, so it cannot roll back a newer change to the rest
    expect((await updated).user).toEqual({
      id: a.user.id,
      location: { latitude: 43.7, longitude: -79.4 },
    });
  });

  test("a profile update carries the name and avatar only", async () => {
    const a = await createUser();
    const b = await createUser();
    await makeGroup(a, b);
    const member = await connect(b.token);

    const updated = next(member, E.MEMBER_UPDATED);
    const res = await as(a.token)
      .patch(`/api/users/${a.user.id}`)
      .field("name", "Alicia");
    expect(res.status).toBe(200);
    expect(await updated).toMatchObject({
      user: { id: a.user.id, name: "Alicia", avatar: null },
      updateType: "profileUpdate",
    });
    expect(Object.keys((await updated).user).sort()).toEqual([
      "avatar",
      "id",
      "name",
    ]);
  });

  // Their header shows the new name and photo without a reload
  test("a profile change reaches the user's other tabs once, in a group or not", async () => {
    const a = await createUser({ email: "alice@example.com" });
    const b = await createUser();
    const outsider = await createUser();
    const tab = record(await connect(a.token));
    const leaked = record(await connect(outsider.token));
    const rename = async (name) => {
      const res = await as(a.token)
        .patch(`/api/users/${a.user.id}`)
        .field("name", name);
      expect(res.status).toBe(200);
      await settle();
    };

    await rename("Alone");
    expect(tab).toEqual([
      {
        event: E.MEMBER_UPDATED,
        payload: expect.objectContaining({
          user: { id: a.user.id, name: "Alone", avatar: null },
        }),
      },
    ]);

    await makeGroup(a, b);
    await settle();
    tab.splice(0);
    await rename("Grouped");
    expect(tab.map((e) => e.payload.user.name)).toEqual(["Grouped"]);
    expect(leaked).toEqual([]);
  });

  test("members never see each other's emails", async () => {
    const a = await createUser({ name: "Alice", email: "alice@example.com" });
    const b = await createUser({ email: "bob@example.com" });
    const c = await createUser({ email: "carol@example.com" });
    const groupId = await makeGroup(a, b);
    const member = await connect(b.token);
    const got = record(member);

    await as(c.token).post(`/api/groups/${await joinCodeOf(groupId)}/join`);
    await move(a);
    await as(a.token).post(`/api/groups/${groupId}/become-driver`);
    await as(a.token)
      .post(`/api/groups/${groupId}/leave`)
      .send({ action: "transfer", newOwnerId: b.user.id });
    await settle();

    expect(got.map((e) => e.event)).toEqual(
      expect.arrayContaining([
        E.NEW_MEMBER,
        E.MEMBER_UPDATED,
        E.DRIVER_CHANGED,
        E.OWNER_CHANGED,
      ]),
    );
    const group = await as(b.token).get(`/api/groups/${groupId}`);
    expect(group.body.members).toHaveLength(2);
    for (const body of [got, group.body]) {
      expect(JSON.stringify(body)).not.toContain("@example.com");
    }
  });

  test("an event sent the moment a socket connects is handled", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    await as(b.token).post(`/api/groups/${groupId}/become-driver`);
    const passenger = await connect(a.token);
    const heading = next(passenger, E.DRIVER_HEADING_UPDATED);

    // Emitted before the handshake completes: the client sends it right
    // after, so the server must already be listening for it
    const driver = ioClient(srv.url, {
      auth: { token: b.token },
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
    });
    open.push(driver);
    driver.emit(E.UPDATE_HEADING, { heading: 45 });
    expect(await heading).toEqual({ userId: b.user.id, heading: 45 });
  });

  test("two tabs of one user both receive events, and closing one keeps the other", async () => {
    const a = await createUser();
    const b = await createUser({ name: "Bob" });
    const tab1 = await connect(b.token);
    const tab2 = await connect(b.token);
    const owner = await connect(a.token);

    // Joining is announced by the server and moves every tab into the room
    const announced = next(owner, E.NEW_MEMBER);
    const groupId = await makeGroup(a, b);
    expect((await announced).user).toMatchObject({
      id: b.user.id,
      name: "Bob",
    });
    expect(roomsOf(tab1)).toContain(groupId);
    expect(roomsOf(tab2)).toContain(groupId);

    const both = [next(tab1, E.MEMBER_UPDATED), next(tab2, E.MEMBER_UPDATED)];
    await move(a);
    await Promise.all(both);

    tab1.close();
    await settle();
    const still = next(tab2, E.MEMBER_UPDATED);
    await move(a, 43.8, -79.5);
    expect((await still).user.location).toEqual({
      latitude: 43.8,
      longitude: -79.5,
    });
  });

  test("leaving removes the socket from the room", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const owner = await connect(a.token);
    const leaver = await connect(b.token);

    const left = next(owner, E.MEMBER_LEFT);
    expect(
      (await as(b.token).post(`/api/groups/${groupId}/leave`)).status,
    ).toBe(200);
    expect((await left).userId).toBe(b.user.id);
    expect(roomsOf(leaver)).not.toContain(groupId);

    const after = record(leaver);
    await move(a);
    await settle();
    expect(after).toEqual([]);
  });

  test("deleting the group tells the members and empties the room", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const member = await connect(b.token);

    const deleted = next(member, E.GROUP_DELETED);
    await as(a.token)
      .post(`/api/groups/${groupId}/leave`)
      .send({ action: "delete" });
    expect((await deleted).userId).toBe(a.user.id);
    expect(srv.io.sockets.adapter.rooms.has(groupId)).toBe(false);
  });

  test("only the driver's heading is broadcast, to the other members", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    await as(b.token).post(`/api/groups/${groupId}/become-driver`);
    const passenger = await connect(a.token);
    const driver = await connect(b.token);
    const driverGot = record(driver);
    const passengerGot = record(passenger);

    passenger.emit(E.UPDATE_HEADING, { heading: 10 });
    driver.emit(E.UPDATE_HEADING, { heading: 90 });
    await settle();
    expect(passengerGot).toEqual([
      {
        event: E.DRIVER_HEADING_UPDATED,
        payload: { userId: b.user.id, heading: 90 },
      },
    ]);
    expect(driverGot).toEqual([]);
  });
});

describe("driver heading", () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // A group of a passenger and a driver, each with a connected socket, and
  // the headings the passenger receives
  const setup = async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    await as(b.token).post(`/api/groups/${groupId}/become-driver`);
    const passenger = await connect(a.token);
    const driver = await connect(b.token);
    const got = record(passenger);
    const headings = () =>
      got
        .filter((e) => e.event === E.DRIVER_HEADING_UPDATED)
        .map((e) => e.payload.heading);
    return { a, b, groupId, driver, headings };
  };

  test("headings outside [0, 360) are ignored", async () => {
    const { driver, headings } = await setup();
    for (const heading of [-1, -0.001, 360, 360.5, 720, NaN, Infinity]) {
      driver.emit(E.UPDATE_HEADING, { heading });
    }
    // Rejected headings do not use up the rate limit
    driver.emit(E.UPDATE_HEADING, { heading: 0 });
    await wait(HEADING_INTERVAL_MS + 100);
    driver.emit(E.UPDATE_HEADING, { heading: 359.9 });
    await settle();
    expect(headings()).toEqual([0, 359.9]);
  });

  test("a flood of headings is throttled", async () => {
    const { driver, headings } = await setup();
    for (let heading = 1; heading <= 20; heading++) {
      driver.emit(E.UPDATE_HEADING, { heading });
    }
    await settle();
    expect(headings()).toEqual([1]);
    await wait(HEADING_INTERVAL_MS);
    driver.emit(E.UPDATE_HEADING, { heading: 180 });
    await settle();
    expect(headings()).toEqual([1, 180]);
  });

  test("headings are throttled per user across sockets", async () => {
    const { b, driver, headings } = await setup();
    const second = await connect(b.token);
    for (let heading = 1; heading <= 10; heading++) {
      driver.emit(E.UPDATE_HEADING, { heading });
      second.emit(E.UPDATE_HEADING, { heading: heading + 100 });
    }
    await settle();
    expect(headings()).toHaveLength(1);
    await wait(HEADING_INTERVAL_MS);
    second.emit(E.UPDATE_HEADING, { heading: 180 });
    await settle();
    expect(headings()).toHaveLength(2);
  });

  test("a user in no group does not query the database", async () => {
    const a = await createUser();
    const socket = await connect(a.token);
    const findUnique = vi.spyOn(prisma.group, "findUnique");
    socket.emit(E.UPDATE_HEADING, { heading: 90 });
    await settle();
    expect(findUnique).not.toHaveBeenCalled();
    findUnique.mockRestore();
  });

  test("a driver who stepped down is no longer relayed", async () => {
    const { b, groupId, driver, headings } = await setup();
    const res = await as(b.token).post(
      `/api/groups/${groupId}/unbecome-driver`,
    );
    expect(res.status).toBe(200);
    driver.emit(E.UPDATE_HEADING, { heading: 90 });
    await settle();
    expect(headings()).toEqual([]);
  });

  test("a member who joins later receives the driver's heading", async () => {
    const { groupId, driver } = await setup();
    const c = await createUser();
    await as(c.token).post(`/api/groups/${await joinCodeOf(groupId)}/join`);
    const late = await connect(c.token);
    const heading = next(late, E.DRIVER_HEADING_UPDATED);
    driver.emit(E.UPDATE_HEADING, { heading: 271.5 });
    expect((await heading).heading).toBe(271.5);
  });
});

describe("connections per user", () => {
  test(`a user cannot open more than ${MAX_SOCKETS_PER_USER} sockets`, async () => {
    const { token } = await createUser();
    const sockets = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) {
      sockets.push(await connect(token));
    }
    await expect(connectSocket(srv, token)).rejects.toThrow(
      "Too many connections",
    );
    // Others are not affected
    await connect((await createUser()).token);

    const closed = new Promise((resolve) =>
      srv.io.sockets.sockets.get(sockets[0].id).once("disconnect", resolve),
    );
    sockets[0].close();
    await closed;
    await connect(token);
  });

  test("parallel handshakes respect the cap", async () => {
    const { token } = await createUser();
    const results = await Promise.allSettled(
      Array.from({ length: MAX_SOCKETS_PER_USER + 3 }, () => connect(token)),
    );
    const connected = results.filter((r) => r.status === "fulfilled");
    expect(connected).toHaveLength(MAX_SOCKETS_PER_USER);
  });
});

describe("room syncs", () => {
  afterEach(() => vi.restoreAllMocks());

  const setGroupId = (u, groupId) =>
    prisma.user.update({ where: { id: u.user.id }, data: { groupId } });
  const leave = (u, groupId) =>
    as(u.token).post(`/api/groups/${groupId}/leave`);

  test("a late room move after a leave does not put the leaver back", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const socket = await connect(b.token);
    expect((await leave(b, groupId)).status).toBe(200);
    // What a join that committed before the leave does last
    await syncGroupRoom(b.user.id);
    expect(roomsOf(socket)).not.toContain(groupId);
    const got = record(socket);
    await move(a);
    await settle();
    expect(got).toEqual([]);
  });

  test("the room follows the database", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a);
    const socket = await connect(b.token);
    await setGroupId(b, groupId);
    await syncGroupRoom(b.user.id);
    expect(roomsOf(socket)).toContain(groupId);
    await setGroupId(b, null);
    await syncGroupRoom(b.user.id);
    expect(roomsOf(socket)).not.toContain(groupId);
  });

  test("overlapping joins and leaves end with rooms matching the database", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a);
    const code = await joinCodeOf(groupId);
    const socket = await connect(b.token);
    for (let i = 0; i < 20; i += 1) {
      // Far more leaves than anybody makes, so out of the rate limit
      await redisClient.del(`membershipRL-user:${b.user.id}`);
      await Promise.all([
        as(b.token).post(`/api/groups/${code}/join`),
        leave(b, groupId),
      ]);
      await settle();
      const { groupId: now } = await prisma.user.findUnique({
        where: { id: b.user.id },
      });
      expect(roomsOf(socket).has(groupId)).toBe(now === groupId);
      if (now) expect((await leave(b, groupId)).status).toBe(200);
    }
  });

  test("concurrent syncs run one at a time and end on the last commit", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a);
    const socket = await connect(b.token);
    await settle();
    const real = prisma.user.findUnique.bind(prisma.user);
    let running = 0;
    let most = 0;
    vi.spyOn(prisma.user, "findUnique").mockImplementation(async (args) => {
      most = Math.max(most, (running += 1));
      try {
        return await real(args);
      } finally {
        running -= 1;
      }
    });
    const syncs = Array.from({ length: 10 }, () => syncGroupRoom(b.user.id));
    await setGroupId(b, groupId);
    syncs.push(syncGroupRoom(b.user.id));
    await Promise.all(syncs);
    expect(most).toBe(1);
    expect(roomsOf(socket)).toContain(groupId);
  });
});

// The handshake reads the user's group before a room sync can see the socket
describe("handshake races", () => {
  afterEach(() => vi.restoreAllMocks());

  // Holds back the nth prisma.user.findUnique for userId with select, after
  // it has run, until release() is called
  const gate = (userId, select, nth = 1) => {
    const real = prisma.user.findUnique.bind(prisma.user);
    let calls = 0;
    let reached;
    let release;
    const opened = new Promise((resolve) => (release = resolve));
    const hit = new Promise((resolve) => (reached = resolve));
    vi.spyOn(prisma.user, "findUnique").mockImplementation(async (args) => {
      const result = await real(args);
      const match =
        args.where.id === userId &&
        JSON.stringify(args.select) === JSON.stringify(select);
      if (match && (calls += 1) === nth) {
        reached();
        await opened;
      }
      return result;
    });
    return { reached: hit, release };
  };
  const handshake = { id: true, groupId: true };
  const sync = { groupId: true };
  const connecting = (token) => {
    const pending = connectSocket(srv, token);
    pending.then((socket) => open.push(socket));
    return pending;
  };

  test("a leave that commits during the handshake does not leave the socket in the old room", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const held = gate(b.user.id, handshake);
    const pending = connecting(b.token);
    await held.reached;
    expect(
      (await as(b.token).post(`/api/groups/${groupId}/leave`)).status,
    ).toBe(200);
    held.release();
    const socket = await pending;
    await settle();
    expect(roomsOf(socket)).toEqual(new Set([socket.id, `user:${b.user.id}`]));
    const got = record(socket);
    await move(a);
    await settle();
    expect(got).toEqual([]);
  });

  test("a join that commits during the handshake still puts the socket in the room", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a);
    const held = gate(b.user.id, handshake);
    const pending = connecting(b.token);
    await held.reached;
    expect(
      (await as(b.token).post(`/api/groups/${await joinCodeOf(groupId)}/join`))
        .status,
    ).toBe(200);
    held.release();
    const socket = await pending;
    await settle();
    expect(roomsOf(socket)).toContain(groupId);
    const updated = next(socket, E.MEMBER_UPDATED);
    await move(a);
    expect((await updated).user.id).toBe(a.user.id);
  });

  test("an account deleted during the handshake is disconnected", async () => {
    const a = await createUser();
    const held = gate(a.user.id, handshake);
    const pending = connecting(a.token);
    await held.reached;
    expect((await as(a.token).delete(`/api/users/${a.user.id}`)).status).toBe(
      204,
    );
    held.release();
    const socket = await pending;
    if (socket.connected) await next(socket, "disconnect");
    expect(socket.connected).toBe(false);
  });

  test("a leave wins over a slower sync from the handshake", async () => {
    const a = await createUser();
    const b = await createUser();
    const groupId = await makeGroup(a, b);
    const held = gate(b.user.id, sync);
    const socket = await connect(b.token);
    await held.reached;
    const left = as(b.token).post(`/api/groups/${groupId}/leave`).then();
    for (let inGroup = true; inGroup; await settle()) {
      inGroup = !!(await prisma.user.count({
        where: { id: b.user.id, groupId },
      }));
    }
    held.release();
    expect((await left).status).toBe(200);
    await settle();
    expect(roomsOf(socket)).not.toContain(groupId);
  });

  test("a failed sync is logged and keeps the socket", async () => {
    const a = await createUser();
    const real = prisma.user.findUnique.bind(prisma.user);
    vi.spyOn(prisma.user, "findUnique").mockImplementation((args) =>
      args.select?.id ? real(args) : Promise.reject(new Error("down")),
    );
    const logged = vi.spyOn(logger, "error");
    const socket = await connect(a.token);
    await settle();
    expect(logged).toHaveBeenCalledWith(
      expect.anything(),
      "Socket group room sync failed",
    );
    expect(socket.connected).toBe(true);
  });
});
