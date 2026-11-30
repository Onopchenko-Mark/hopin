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
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import {
  TEST_PASSWORD,
  connectSocket,
  createUser,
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
});
