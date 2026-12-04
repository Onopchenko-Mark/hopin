import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import request from "supertest";
import { prisma } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";
import { startServer } from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());
afterEach(() => vi.restoreAllMocks());

test("ready when Postgres and Redis answer, with the deployed commit", async () => {
  const res = await request(srv.server).get("/api/ready");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    status: "ready",
    postgres: "ok",
    redis: "ok",
    version: "dev",
  });
});

test("not ready when the database fails", async () => {
  vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("down"));
  const res = await request(srv.server).get("/api/ready");
  expect(res.status).toBe(503);
  expect(res.body).toMatchObject({ postgres: "down", redis: "ok" });
});

test("not ready, within a few seconds, when Redis hangs", async () => {
  vi.spyOn(redisClient, "ping").mockReturnValueOnce(new Promise(() => {}));
  const res = await request(srv.server).get("/api/ready");
  expect(res.status).toBe(503);
  expect(res.body).toMatchObject({
    status: "unavailable",
    postgres: "ok",
    redis: "down",
  });
});
