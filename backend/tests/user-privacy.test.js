import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import {
  TEST_PASSWORD,
  createUser,
  startServer,
  joinCodeOf,
} from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

// as(token).get(url) and so on: a Supertest request with the bearer token set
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

describe("user lookup endpoints are gone", () => {
  test.each([
    "/api/users",
    "/api/users/by-email?email=b@example.com",
    "/api/users/:other",
    "/api/users/:self",
  ])("GET %s is 404", async (path) => {
    const a = await createUser({ email: "a@example.com" });
    const b = await createUser({ email: "b@example.com" });
    const url = path.replace(":other", b.user.id).replace(":self", a.user.id);
    const res = await as(a.token).get(url);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("b@example.com");
  });
});

test("the password hash is never loaded unless selected", async () => {
  const { user } = await createUser();
  const row = await prisma.user.findUnique({ where: { id: user.id } });
  expect(row).not.toHaveProperty("password");
});

test("no response that returns users contains a password", async () => {
  const owner = await createUser({ name: "Owner", email: "owner@example.com" });
  const member = await createUser({
    name: "Member",
    email: "member@example.com",
  });
  const o = as(owner.token);
  const m = as(member.token);

  const signin = await request(srv.server)
    .post("/api/auth/signin")
    .send({ email: "owner@example.com", password: TEST_PASSWORD });
  const group = await o.post("/api/groups");
  const groupId = group.body.id;

  const responses = [
    signin,
    await o.get("/api/auth/me"),
    await o.post("/api/auth/validate-token"),
    await o.patch(`/api/users/${owner.user.id}`).field("name", "Owner Two"),
    await o.patch(`/api/users/${owner.user.id}`).field("avatar", ""),
    await o
      .patch(`/api/users/${owner.user.id}/position?field=location`)
      .send({ latitude: 43.7, longitude: -79.4 }),
    group,
    await m.post(`/api/groups/${await joinCodeOf(groupId)}/join`),
    await o.get(`/api/groups/${groupId}`),
    await m.get("/api/users/me/group"),
    await m.post(`/api/groups/${groupId}/become-driver`),
    await o.post(`/api/groups/${groupId}/become-driver`),
    await o.put(`/api/groups/${groupId}/route`).send({ legs: [] }),
    await m.post(`/api/groups/${groupId}/unbecome-driver`),
  ];

  for (const res of responses) {
    expect(res.status, `${res.req.method} ${res.req.path}`).toBeLessThan(500);
    expect(JSON.stringify(res.body)).not.toMatch(/password|\$2[aby]\$/);
  }
  expect(group.status).toBe(201);
  expect(responses[7].body.members).toHaveLength(2);
  // The profile and position responses are the caller's own safe record
  expect(responses[3].body).toMatchObject({
    id: owner.user.id,
    name: "Owner Two",
  });
  expect(responses[4].body).toMatchObject({
    id: owner.user.id,
    name: "Owner Two",
  });
  expect(responses[5].body.location).toEqual({
    latitude: 43.7,
    longitude: -79.4,
  });
});
