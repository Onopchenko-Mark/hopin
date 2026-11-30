import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { createUser, startServer } from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

const place = {
  name: "CN Tower",
  address: "290 Bremner Blvd, Toronto",
  location: { latitude: 43.6426, longitude: -79.3871 },
};

test.each([
  ["patch", "/position?field=location", { latitude: 1, longitude: 1 }],
  ["patch", "/destination", place],
  ["delete", "/destination"],
  ["get", "/subscription-status"],
  ["delete", ""],
])("%s /api/users/:other%s is 403", async (method, path, body) => {
  const a = await createUser();
  const b = await createUser();
  const before = await prisma.user.findUnique({ where: { id: b.user.id } });

  let req = request(srv.server)
    [method](`/api/users/${b.user.id}${path}`)
    .set("Authorization", `Bearer ${a.token}`);
  if (body) req = req.send(body);
  const res = await req;

  expect(res.status).toBe(403);
  expect(res.body).toEqual({ error: "You can only access your own account" });
  expect(await prisma.user.findUnique({ where: { id: b.user.id } })).toEqual(
    before,
  );
});
