import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { startServer } from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

const signin = (email, password) =>
  request(srv.server).post("/api/auth/signin").send({ email, password });

test("a 72-byte password signs up and signs in", async () => {
  const password = "Aa1!" + "x".repeat(68);
  const res = await request(srv.server)
    .post("/api/auth/signup")
    .send({ name: "Ann Lee", email: "ann@example.com", password });
  expect(res.status).toBe(201);
  expect((await signin("ann@example.com", password)).status).toBe(200);
});

// Sign-in has no limit, so accounts made before sign-up had one still work
test("an account with a longer password still signs in", async () => {
  const password = "Aa1!" + "y".repeat(76);
  await prisma.user.create({
    data: {
      name: "Old",
      email: "old@example.com",
      password: await bcrypt.hash(password, 4),
      color: "#000",
    },
  });
  expect((await signin("old@example.com", password)).status).toBe(200);
});
