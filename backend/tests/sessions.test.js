import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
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
import redisClient from "../lib/redis.js";
import { invalidateJWT, signJWT } from "../utils/jwt.js";
import { parseBearer } from "../middleware/auth.js";
import {
  TEST_PASSWORD,
  connectSocket,
  createUser,
  failTokenLookups,
  startServer,
} from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => srv.close());

const signin = (email, password = TEST_PASSWORD) =>
  request(srv.server).post("/api/auth/signin").send({ email, password });
const validate = (token) =>
  request(srv.server)
    .post("/api/auth/validate-token")
    .set("Authorization", `Bearer ${token}`);

describe("account deletion", () => {
  test("signs the account out on every device", async () => {
    const { user, token: phone } = await createUser();
    const laptop = (await signin(user.email)).body.accessToken;
    const other = await createUser();
    const laptopSocket = await connectSocket(srv, laptop);
    const closed = new Promise((resolve) =>
      laptopSocket.once("disconnect", resolve),
    );

    const res = await request(srv.server)
      .delete(`/api/users/${user.id}`)
      .set("Authorization", `Bearer ${phone}`);
    expect(res.status).toBe(204);
    await closed;

    for (const token of [phone, laptop]) {
      const after = await validate(token);
      // 401 is what makes the frontend sign out
      expect(after.status).toBe(401);
      expect(after.body).toEqual({ error: "Invalid or expired token" });
      await expect(connectSocket(srv, token)).rejects.toThrow(
        "Authentication error",
      );
    }
    expect(await redisClient.keys(`user-tokens:${user.id}`)).toEqual([]);
    // Nobody else is signed out
    expect((await validate(other.token)).status).toBe(200);
  });

  test("a token issued after the account was deleted is refused", async () => {
    const { user, token } = await createUser();
    const res = await request(srv.server)
      .delete(`/api/users/${user.id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(204);
    // As from a sign-in that read the account before it was deleted
    const late = await signJWT(user.id, user.email);
    const after = await validate(late);
    expect(after.status).toBe(401);
    expect(after.body).toEqual({ error: "Invalid or expired token" });
    await expect(connectSocket(srv, late)).rejects.toThrow(
      "Authentication error",
    );
  });

  test("a sign-in racing the account's deletion gets no working token", async () => {
    const { user, token } = await createUser();
    vi.spyOn(bcrypt, "compare").mockImplementationOnce(async () => {
      const res = await request(srv.server)
        .delete(`/api/users/${user.id}`)
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(204);
      return true;
    });
    const res = await signin(user.email);
    expect(res.status).toBe(200);
    expect((await validate(res.body.accessToken)).status).toBe(401);
  });

  test("the account's token list drops tokens that have expired", async () => {
    const { user } = await createUser();
    const key = `user-tokens:${user.id}`;
    await redisClient.zAdd(key, { score: 1, value: "long-expired" });
    await signin(user.email);
    const listed = await redisClient.zRange(key, 0, -1);
    expect(listed).toHaveLength(2);
    expect(listed).not.toContain("long-expired");
  });
});

describe("sign-in", () => {
  // Without the dummy comparison an unknown email is answered without hashing,
  // much faster than a wrong password, which tells which emails have accounts
  test("an unknown email costs a password hash like a wrong password", async () => {
    const { user } = await createUser();
    const google = await prisma.user.create({
      data: { name: "G", email: "google@example.com", color: "#000" },
    });
    const compare = vi.spyOn(bcrypt, "compare");

    for (const email of [user.email, "nobody@example.com", google.email]) {
      compare.mockClear();
      const res = await signin(email, "Wrong-password1");
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "Invalid email or password" });
      expect(compare).toHaveBeenCalledTimes(1);
    }
  });

  // A client-chosen jti and expiry would let anyone fill Redis with keys
  test("ignores a token in the Authorization header", async () => {
    const { user } = await createUser();
    const other = await createUser();
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const jti = "forged-" + "a".repeat(2000);
    const forged = [
      jwt.sign({ jti, exp: 9999999999 }, "wrong-secret"),
      `${b64({ alg: "none", typ: "JWT" })}.${b64({ jti, exp: 9999999999 })}.`,
      other.token,
    ];
    for (const token of forged) {
      const res = await signin(user.email).set(
        "Authorization",
        `Bearer ${token}`,
      );
      expect(res.status).toBe(200);
    }
    expect((await validate(other.token)).status).toBe(200);
  });
});

describe("the Authorization header", () => {
  test.each([
    ["Bearer <token>", (t) => `Bearer ${t}`, 200],
    ["the scheme in another case", (t) => `bearer ${t}`, 200],
    ["no scheme", (t) => t, 401],
    ["another scheme", (t) => `Basic ${t}`, 401],
    ["a scheme with nothing after it", () => "Bearer", 401],
    ["two tokens", (t) => `Bearer ${t} ${t}`, 401],
  ])("%s", async (_, header, status) => {
    const { token } = await createUser();
    const res = await request(srv.server)
      .post("/api/auth/validate-token")
      .set("Authorization", header(token));
    expect(res.status).toBe(status);
  });

  test.each([
    [undefined, null],
    ["", null],
    ["Bearer abc", "abc"],
    ["BEARER  abc", "abc"],
    ["Token abc", null],
    ["Bearer a b", null],
  ])("parseBearer(%j) is %j", (header, token) => {
    expect(parseBearer(header)).toBe(token);
  });
});

describe("sign-out", () => {
  test("revokes only that token by deleting its jti", async () => {
    const { user, token } = await createUser();
    const laptop = (await signin(user.email)).body.accessToken;
    const { jti } = jwt.decode(token);
    const out = await request(srv.server)
      .post("/api/auth/signout")
      .set("Authorization", `Bearer ${token}`);
    expect(out.status).toBe(200);
    expect(await redisClient.exists(`jti:${jti}`)).toBe(0);
    expect(
      await redisClient.zRange(`user-tokens:${user.id}`, 0, -1),
    ).not.toContain(jti);
    expect((await validate(token)).status).toBe(401);
    expect((await validate(laptop)).status).toBe(200);
  });

  test("a token the server did not sign revokes nothing", async () => {
    const { token } = await createUser();
    const { jti } = jwt.decode(token);
    await invalidateJWT(jwt.sign({ jti, exp: 9999999999 }, "nope"));
    expect((await validate(token)).status).toBe(200);
  });
});

describe("an outage while checking a token", () => {
  test("is a 500, not a sign-out", async () => {
    const { token } = await createUser();
    failTokenLookups();
    for (const [method, path] of [
      ["get", "/api/auth/me"],
      ["post", "/api/auth/validate-token"],
    ]) {
      const res = await request(srv.server)
        [method](path)
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "Internal server error" });
    }
  });
});

test("rejects a token that reuses another account's jti", async () => {
  const a = await createUser();
  const b = await createUser();
  const { jti } = jwt.decode(a.token);
  expect(await redisClient.get(`jti:${jti}`)).toBe(a.user.id);
  const forged = jwt.sign(
    { id: b.user.id, email: b.user.email, type: "access", jti },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );
  for (const res of [
    await request(srv.server)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${forged}`),
    await request(srv.server)
      .delete(`/api/users/${b.user.id}`)
      .set("Authorization", `Bearer ${forged}`),
  ]) {
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Invalid or expired token" });
  }
  await expect(connectSocket(srv, forged)).rejects.toThrow(
    "Authentication error",
  );
  expect((await validate(a.token)).status).toBe(200);
});
