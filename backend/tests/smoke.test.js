import { afterAll, beforeAll, describe, expect, test } from "vitest";
import request from "supertest";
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
afterAll(() => srv.close());

describe("http", () => {
  test("health", async () => {
    const res = await request(srv.server).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "Backend service healthy" });
  });

  test("signup then signin issues a token whose jti is stored", async () => {
    const email = "new@example.com";
    const signup = await request(srv.server)
      .post("/api/auth/signup")
      .send({ name: "New User", email, password: TEST_PASSWORD });
    expect(signup.status).toBe(201);
    expect(await prisma.user.count({ where: { email } })).toBe(1);

    const signin = await request(srv.server)
      .post("/api/auth/signin")
      .send({ email, password: TEST_PASSWORD });
    expect(signin.status).toBe(200);
    expect(signin.body.accessToken).toEqual(expect.any(String));
    expect(await redisClient.keys("jti:*")).toHaveLength(1);
  });

  test("an authenticated request returns the caller", async () => {
    const { user, token } = await createUser({ name: "Alice" });
    const res = await request(srv.server)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: user.id, name: "Alice" });
  });

  test("the same request without a token is rejected", async () => {
    const res = await request(srv.server).get("/api/auth/me");
    expect(res.status).toBe(401);
  });
});

describe("socket", () => {
  test("connects with a valid token", async () => {
    const { user, token } = await createUser();
    const socket = await connectSocket(srv, token);
    try {
      expect(socket.connected).toBe(true);
      expect(srv.io.sockets.sockets.get(socket.id).rooms).toContain(
        `user:${user.id}`,
      );
    } finally {
      socket.close();
    }
  });

  test("rejects a handshake without a token", async () => {
    await expect(connectSocket(srv)).rejects.toThrow(
      "Authentication token missing",
    );
  });
});
