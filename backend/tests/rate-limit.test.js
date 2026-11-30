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
import { TEST_PASSWORD, createUser, startServer } from "./helpers.js";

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
