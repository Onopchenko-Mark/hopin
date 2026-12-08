import bcrypt from "bcrypt";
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
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import { SocketEvents as E } from "../lib/socket-events.js";
import { POSITION_LIMIT, DESTINATION_LIMIT } from "../routes/user-router.js";
import {
  MEMBERSHIP_LIMIT,
  ROUTE_LIMIT,
  TRIP_PROGRESS_LIMIT,
} from "../routes/group-router.js";
import {
  TEST_PASSWORD,
  connectSocket,
  createUser,
  encodePolyline6,
  startServer,
} from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

// The tests set TRUST_PROXY=1 as production does, so X-Forwarded-For stands
// in for the client address nginx would append
const signin = (email, password, ip = "203.0.113.1") =>
  request(srv.server)
    .post("/api/auth/signin")
    .set("X-Forwarded-For", ip)
    .send({ email, password });

describe("sign-in rate limit", () => {
  test("a couple of typos are no lockout", async () => {
    await createUser({ email: "a@example.com" });
    expect((await signin("a@example.com", "typo1")).status).toBe(401);
    const second = await signin("a@example.com", "typo2");
    expect(second.status).toBe(401);
    expect(second.headers["retry-after"]).toBeUndefined();
    expect((await signin("a@example.com", TEST_PASSWORD)).status).toBe(200);
  });

  test("five failures block that email from that IP only, for at most 15 minutes", async () => {
    await createUser({ email: "a@example.com" });
    await createUser({ email: "b@example.com" });
    for (let i = 0; i < 5; i++) {
      expect((await signin("a@example.com", "wrong")).status).toBe(401);
    }
    const blocked = await signin("a@example.com", TEST_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: expect.any(String) });
    const retryAfter = Number(blocked.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);

    expect((await signin("b@example.com", TEST_PASSWORD)).status).toBe(200);
    expect(
      (await signin("a@example.com", TEST_PASSWORD, "203.0.113.2")).status,
    ).toBe(200);
  });

  test("changing the email's case gives no extra attempts", async () => {
    await createUser({ email: "a@example.com" });
    for (const email of ["a@example.com", "A@example.com", "a@EXAMPLE.com"]) {
      expect((await signin(email, "wrong")).status).toBe(401);
    }
    expect((await signin("A@Example.com", "wrong")).status).toBe(401);
    expect((await signin("A@EXAMPLE.COM", "wrong")).status).toBe(401);
    expect((await signin("a@example.com", TEST_PASSWORD)).status).toBe(429);
  });

  test("a successful sign-in clears that email's failures", async () => {
    await createUser({ email: "a@example.com" });
    for (let i = 0; i < 4; i++) await signin("a@example.com", "wrong");
    expect((await signin("a@example.com", TEST_PASSWORD)).status).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await signin("a@example.com", "wrong")).status).toBe(401);
    }
  });

  test("an IP guessing across many emails is blocked, other IPs are not", async () => {
    await createUser({ email: "a@example.com" });
    const ip = "198.51.100.7";
    for (let i = 0; i < 30; i++) {
      expect((await signin(`nobody${i}@example.com`, "wrong", ip)).status).toBe(
        401,
      );
    }
    expect((await signin("a@example.com", TEST_PASSWORD, ip)).status).toBe(429);
    expect(
      (await signin("a@example.com", TEST_PASSWORD, "198.51.100.8")).status,
    ).toBe(200);
  });

  test("signing in to one's own account does not reset the IP's failures", async () => {
    await createUser({ email: "own@example.com" });
    const ip = "198.51.100.9";
    for (let i = 0; i < 30; i++) {
      expect((await signin(`victim${i}@example.com`, "wrong", ip)).status).toBe(
        401,
      );
      if (i % 5 === 0 && i < 25) {
        expect(
          (await signin("own@example.com", TEST_PASSWORD, ip)).status,
        ).toBe(200);
      }
    }
    expect((await signin("victim99@example.com", "wrong", ip)).status).toBe(
      429,
    );
  });
});

// A failure on these is no guess at a credential, so nothing is reserved
test("session routes have no failed-attempt limiter", async () => {
  const { token } = await createUser();
  const as = (method, path) =>
    request(srv.server)
      [method](path)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Forwarded-For", "203.0.113.90");
  expect((await as("get", "/api/auth/me")).status).toBe(200);
  expect((await as("post", "/api/auth/validate-token")).status).toBe(200);
  expect((await as("post", "/api/auth/signout")).status).toBe(200);
  expect(await redisClient.keys("*RL*")).toEqual([]);
});

describe("sign-up rate limit", () => {
  const signup = (email, ip = "203.0.113.20") =>
    request(srv.server)
      .post("/api/auth/signup")
      .set("X-Forwarded-For", ip)
      .send({ name: "Ann Lee", email, password: TEST_PASSWORD });

  test("probing one existing email is limited per email", async () => {
    await createUser({ email: "a@example.com" });
    for (let i = 0; i < 10; i++) {
      expect((await signup("a@example.com")).status).toBe(409);
    }
    const blocked = await signup("a@example.com");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "Too many sign-up attempts. Try again later.",
    });
    const retryAfter = Number(blocked.headers["retry-after"]);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(600);
    expect((await signup("a@example.com", "203.0.113.21")).status).toBe(409);
  });

  test("an IP creating many accounts is limited", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await signup(`new${i}@example.com`)).status).toBe(201);
    }
    expect((await signup("new20@example.com")).status).toBe(429);
    expect(await prisma.user.count()).toBe(20);
    expect((await signup("new20@example.com", "203.0.113.21")).status).toBe(
      201,
    );
  });

  test("existing and new emails share the IP's budget", async () => {
    for (let i = 0; i < 10; i++) {
      await createUser({ email: `old${i}@example.com` });
      expect((await signup(`new${i}@example.com`)).status).toBe(201);
      expect((await signup(`old${i}@example.com`)).status).toBe(409);
    }
    expect((await signup("new10@example.com")).status).toBe(429);
  });
});

describe("parallel sign-ins", () => {
  const statuses = async (requests) =>
    (await Promise.all(requests)).map((r) => r.status).sort();
  const count = (list, status) => list.filter((s) => s === status).length;

  test("parallel guesses get no more than five attempts", async () => {
    await createUser({ email: "a@example.com" });
    const compare = vi.spyOn(bcrypt, "compare");
    // The right password among them is refused or one of the five
    const results = await statuses([
      ...Array.from({ length: 9 }, () => signin("a@example.com", "wrong")),
      signin("a@example.com", TEST_PASSWORD),
    ]);
    expect(compare).toHaveBeenCalledTimes(5);
    compare.mockRestore();
    expect(count(results, 401) + count(results, 200)).toBe(5);
    expect(count(results, 429)).toBe(5);
    if (count(results, 200) === 0) {
      expect((await signin("a@example.com", TEST_PASSWORD)).status).toBe(429);
    }
  });

  test("parallel guesses across emails respect the IP limit", async () => {
    const results = await statuses(
      Array.from({ length: 40 }, (_, i) =>
        signin(`nobody${i}@example.com`, "wrong", "198.51.100.20"),
      ),
    );
    expect(count(results, 401)).toBeLessThanOrEqual(30);
    expect(count(results, 401) + count(results, 429)).toBe(40);
  });

  test("a rejected request does not use up attempts", async () => {
    await createUser({ email: "a@example.com" });
    for (let i = 0; i < 5; i++) await signin("a@example.com", "wrong");
    for (let i = 0; i < 5; i++) {
      expect((await signin("a@example.com", "wrong")).status).toBe(429);
    }
    // The IP has 5 failures, not 10: 25 more fit within its 30
    for (let i = 0; i < 25; i++) {
      expect((await signin(`other${i}@example.com`, "wrong")).status).toBe(401);
    }
    expect((await signin("other@example.com", "wrong")).status).toBe(429);
  });
});

describe("limiter keys", () => {
  const expectSmallKeys = async () => {
    const keys = await redisClient.keys("*");
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key.length).toBeLessThan(200);
  };

  test("an oversized email does not become a large Redis key", async () => {
    const res = await signin("a".repeat(90_000), "x", "203.0.113.50");
    expect(res.status).toBe(400);
    await expectSmallKeys();
  });

  test("an oversized email next to a Google token does not either", async () => {
    const res = await request(srv.server)
      .post("/api/auth/google")
      .set("X-Forwarded-For", "203.0.113.51")
      .send({ idToken: "x", email: "a".repeat(90_000) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    await expectSmallKeys();
  });

  test("the raw email is not stored in key names", async () => {
    expect((await signin("leak@example.com", "wrong")).status).toBe(401);
    const keys = await redisClient.keys("*");
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => key.includes("leak@example.com"))).toEqual([]);
  });
});

describe("client address", () => {
  afterEach(() => vi.unstubAllEnvs());

  test("without TRUST_PROXY a client cannot pick its address", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    const app = createApp();
    await createUser({ email: "a@example.com" });
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post("/api/auth/signin")
        .set("X-Forwarded-For", `203.0.113.${i}`)
        .send({ email: "a@example.com", password: "wrong" });
      expect(res.status).toBe(401);
    }
    const res = await request(app)
      .post("/api/auth/signin")
      .set("X-Forwarded-For", "203.0.113.99")
      .send({ email: "a@example.com", password: TEST_PASSWORD });
    expect(res.status).toBe(429);
  });
});

describe("API request limit", () => {
  test("caps each address per minute, but never the health checks", async () => {
    const app = createApp({ apiLimit: 2 });
    const get = (path, ip = "203.0.113.1") =>
      request(app).get(path).set("X-Forwarded-For", ip);
    for (let i = 0; i < 2; i++) {
      expect((await get("/api/nothing")).status).toBe(404);
    }
    const blocked = await get("/api/nothing");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: "Too many requests. Try again in a minute.",
    });
    expect(blocked.headers["ratelimit-policy"]).toMatch(/q=2; w=60/);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      expect((await get("/api/health")).status).toBe(200);
      expect((await get("/api/ready")).status).toBe(200);
    }
    expect((await get("/api/nothing", "203.0.113.2")).status).toBe(404);
  });
});

describe("profile update rate limit", () => {
  const patchName = (u, name, id = u.user.id) =>
    request(srv.server)
      .patch(`/api/users/${id}`)
      .set("Authorization", `Bearer ${u.token}`)
      .field("name", name);

  test("ten rejected updates block the next for that account", async () => {
    const a = await createUser();
    const b = await createUser();
    for (let i = 0; i < 9; i++) {
      expect((await patchName(a, "<b>bold</b>")).status).toBe(400);
    }
    // Someone else's account counts as well
    expect((await patchName(a, "Fine", b.user.id)).status).toBe(403);
    const blocked = await patchName(a, "Fine");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await patchName(b, "Fine")).status).toBe(200);
  });

  test("a successful update clears the account's failures", async () => {
    const a = await createUser();
    for (let i = 0; i < 9; i++) await patchName(a, "<b>bold</b>");
    expect((await patchName(a, "Fine")).status).toBe(200);
    for (let i = 0; i < 9; i++) {
      expect((await patchName(a, "<b>bold</b>")).status).toBe(400);
    }
  });
});

describe("update rate limits", () => {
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
  const expectLimited = (res) => {
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: expect.any(String) });
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  };
  // a drives a group b is in
  const group = async () => {
    const [a, b] = [await createUser(), await createUser()];
    const { body } = await as(a).post("/api/groups");
    expect((await as(b).post(`/api/groups/${body.joinCode}/join`)).status).toBe(
      200,
    );
    expect(
      (await as(a).post(`/api/groups/${body.id}/become-driver`)).status,
    ).toBe(200);
    return { a, b, groupId: body.id };
  };
  const position = (u, latitude) =>
    as(u)
      .patch(`/api/users/${u.user.id}/position`)
      .send({ latitude, longitude: -79.38 });
  const stop = (id) => ({
    id,
    name: id,
    color: "#3366ff",
    location: { latitude: 43.65, longitude: -79.38 },
  });
  const route = (a, b) => ({
    geometry: encodePolyline6([
      [-79.39, 43.66],
      [-79.38, 43.65],
    ]),
    distance: 3000,
    duration: 600,
    legs: [1000, 1000, 1000],
    checkpoints: [
      stop(`${b.user.id}:pickup`),
      stop(`${b.user.id}:dropoff`),
      stop(`${a.user.id}:dropoff`),
    ],
  });

  test("position updates are limited per user and a limited one is not sent", async () => {
    const { a, b } = await group();
    for (let i = 0; i < POSITION_LIMIT.perUser; i++) {
      expect((await position(a, 43 + i / 100)).status).toBe(200);
    }
    const socket = await connectSocket(srv, b.token);
    const events = [];
    socket.on(E.MEMBER_UPDATED, (payload) => events.push(payload));
    expectLimited(await position(a, 44));
    expect((await position(b, 44)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    socket.close();
    const stored = await prisma.user.findUnique({ where: { id: a.user.id } });
    expect(stored.location.latitude).not.toBe(44);
    // Only b's update reached the group
    expect(events.map((e) => e.user.id)).toEqual([b.user.id]);
  });

  test("setting and clearing a destination share one budget", async () => {
    const { a } = await group();
    const url = `/api/users/${a.user.id}/destination`;
    const place = {
      name: "CN Tower",
      address: "290 Bremner Blvd",
      location: { latitude: 43.6426, longitude: -79.3871 },
    };
    for (let i = 0; i < DESTINATION_LIMIT.perUser; i++) {
      const res = await (i % 2
        ? as(a).delete(url)
        : as(a).patch(url).send(place));
      expect(res.status).toBe(200);
    }
    expectLimited(await as(a).delete(url));
    expectLimited(await as(a).patch(url).send(place));
  });

  test("route changes and trip progress are limited per driver", async () => {
    const { a, b, groupId } = await group();
    for (let i = 0; i < ROUTE_LIMIT.perUser; i++) {
      const res = await as(a)
        .put(`/api/groups/${groupId}/route`)
        .send(route(a, b));
      expect(res.status).toBe(200);
    }
    expectLimited(
      await as(a).put(`/api/groups/${groupId}/route`).send(route(a, b)),
    );

    const started = await as(a).post(`/api/groups/${groupId}/trip`);
    expect(started.status).toBe(201);
    // Checks the first stop off and undoes it, in turn
    const stopId = started.body.stops[0].id;
    const body = (i) => ({ from: i % 2, doneStops: (i + 1) % 2, stopId });
    for (let i = 0; i < TRIP_PROGRESS_LIMIT.perUser; i++) {
      const res = await as(a)
        .put(`/api/groups/${groupId}/trip/progress`)
        .send(body(i));
      expect(res.status).toBe(200);
    }
    expectLimited(
      await as(a)
        .put(`/api/groups/${groupId}/trip/progress`)
        .send(body(TRIP_PROGRESS_LIMIT.perUser)),
    );
  });

  test("membership changes share one budget per user", async () => {
    const { a, b, groupId } = await group();
    const changes = [
      () => as(a).post(`/api/groups/${groupId}/unbecome-driver`),
      () => as(a).post(`/api/groups/${groupId}/become-driver`),
      () => as(a).post(`/api/groups/${groupId}/join-code`),
    ];
    // Creating the group and becoming its driver were two
    for (let i = 0; i < MEMBERSHIP_LIMIT.perUser - 2; i++) {
      expect((await changes[i % changes.length]()).status).toBe(200);
    }
    for (const send of [
      ...changes,
      () => as(a).delete(`/api/groups/${groupId}/members/${b.user.id}`),
      () => as(a).post(`/api/groups/${groupId}/leave`),
      () => as(a).post("/api/groups"),
    ]) {
      expectLimited(await send());
    }
    // Per user: b still can
    expect((await as(b).post(`/api/groups/${groupId}/leave`)).status).toBe(200);
  });
});
