import request from "supertest";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { prisma } from "../lib/prisma.js";
import { deleteAccount } from "../lib/accounts.js";
import { createUser, startServer } from "./helpers.js";

// A broadcast that fails must not skip the cleanup after it
vi.mock("../lib/groups.js", async (orig) => ({
  ...(await orig()),
  announceRemoval: vi.fn().mockRejectedValue(new Error("boom")),
}));

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

test("a failed broadcast still revokes the deleted account's tokens", async () => {
  const [a, b] = [await createUser(), await createUser()];
  const auth = (u) => ({ Authorization: `Bearer ${u.token}` });
  const res = await request(srv.server).post("/api/groups").set(auth(a));
  expect(res.status).toBe(201);
  const join = await request(srv.server)
    .post(`/api/groups/${res.body.joinCode}/join`)
    .set(auth(b));
  expect(join.status).toBe(200);

  await expect(deleteAccount(a.user.id)).rejects.toThrow("boom");
  expect(await prisma.user.findUnique({ where: { id: a.user.id } })).toBeNull();
  const after = await request(srv.server)
    .get("/api/users/me/group")
    .set(auth(a));
  expect(after.status).toBe(401);
});
