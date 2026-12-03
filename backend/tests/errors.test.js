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
import { logger } from "../lib/logger.js";
import { createUser, startServer } from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => srv.close());

// The one error shape, with nothing of the server's internals in it
const expectJsonError = (res, status) => {
  expect(res.status).toBe(status);
  expect(res.headers["content-type"]).toMatch(/^application\/json/);
  expect(res.body).toEqual({ error: expect.any(String) });
  expect(res.text).not.toMatch(/<html|<pre|node_modules|\/(Users|app)\//i);
};

describe("errors are answered in JSON", () => {
  test.each([
    ["no token on a group route", (r) => r.get("/api/groups/ABCD-EFGH"), 401],
    [
      "malformed JSON",
      (r) =>
        r
          .post("/api/auth/signin")
          .set("Content-Type", "application/json")
          .send('{"email":'),
      400,
    ],
    [
      "a body over the limit",
      (r) =>
        r
          .post("/api/auth/signin")
          .send({ email: "a@example.com", password: "x".repeat(200_000) }),
      413,
    ],
    ["an unknown route", (r) => r.get("/api/nothing-here"), 404],
    [
      "the wrong content type",
      async (r) => {
        const { user, token } = await createUser();
        return r
          .patch(`/api/users/${user.id}/destination`)
          .set("Authorization", `Bearer ${token}`)
          .set("Content-Type", "text/plain")
          .send("CN Tower");
      },
      400,
    ],
  ])("%s", async (_, send, status) => {
    expectJsonError(await send(request(srv.server)), status);
  });

  test.each([
    ["an unexpected failure", {}],
    // Such as a payment provider's error: its message is not for the client
    ["a library error that carries a 4xx status", { status: 400 }],
  ])("%s is a generic 500", async (_, fields) => {
    const { token } = await createUser();
    const failure = Object.assign(
      new Error("connect ECONNREFUSED /Users/someone/secret.sock"),
      fields,
    );
    vi.spyOn(prisma.group, "findUnique").mockRejectedValue(failure);
    const logged = vi.spyOn(logger, "error");
    const res = await request(srv.server)
      .get("/api/groups/ABCD-EFGH")
      .set("Authorization", `Bearer ${token}`);
    expectJsonError(res, 500);
    expect(res.body.error).toBe("Internal server error");
    // The details the client does not get are in the server's log
    expect(logged).toHaveBeenCalledWith({ err: failure }, expect.any(String));
  });
});

describe("request log", () => {
  test("has one line per answered request", async () => {
    const logged = vi.spyOn(logger, "info");
    await request(srv.server).get("/api/nothing-here?x=1");
    expect(logged).toHaveBeenCalledWith(
      {
        method: "GET",
        url: "/api/nothing-here?x=1",
        status: 404,
        ms: expect.any(Number),
      },
      "request",
    );
  });

  test("leaves out health checks", async () => {
    const logged = vi.spyOn(logger, "info");
    await request(srv.server).get("/api/health");
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("CORS", () => {
  test("another origin gets no CORS headers rather than a 500", async () => {
    const res = await request(srv.server)
      .get("/api/health")
      .set("Origin", "https://evil.example.com");
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("another origin's preflight is refused quietly", async () => {
    const logged = vi.spyOn(logger, "error");
    const res = await request(srv.server)
      .options("/api/auth/signin")
      .set("Origin", "https://evil.example.com")
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");
    // Express answers OPTIONS itself; without CORS headers the browser
    // refuses to send the request
    expect(res.status).toBeLessThan(400);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers["access-control-allow-methods"]).toBeUndefined();
    expect(logged).not.toHaveBeenCalled();
  });

  test("the frontend's origin is allowed", async () => {
    const res = await request(srv.server)
      .get("/api/health")
      .set("Origin", process.env.CLIENT_URI);
    expect(res.headers["access-control-allow-origin"]).toBe(
      process.env.CLIENT_URI,
    );
  });
});

describe("auth input is validated", () => {
  const valid = {
    name: "Ann Lee",
    email: "ann@example.com",
    password: "Passw0rd!",
  };
  test.each([
    ["sign-up without a password", "signup", { ...valid, password: undefined }],
    [
      "sign-up with a non-string password",
      "signup",
      { ...valid, password: 12345678 },
    ],
    [
      "sign-up with a weak password",
      "signup",
      { ...valid, password: "password" },
    ],
    [
      "sign-up with a password over 72 bytes",
      "signup",
      { ...valid, password: "Passw0rd!" + "x".repeat(64) },
    ],
    [
      "sign-up with a password under 72 characters but over 72 bytes",
      "signup",
      { ...valid, password: "Aa1!" + "\u00e9".repeat(35) },
    ],
    ["sign-up with a malformed email", "signup", { ...valid, email: "ann@" }],
    [
      "sign-up with HTML in the email",
      "signup",
      { ...valid, email: "<b>ann@example.com</b>" },
    ],
    [
      "sign-up with HTML in the name",
      "signup",
      { ...valid, name: "<b>Ann</b>" },
    ],
    ["sign-up with a blank name", "signup", { ...valid, name: "   " }],
    [
      "sign-in with a non-string password",
      "signin",
      { email: valid.email, password: ["x"] },
    ],
    [
      "sign-in with an object for an email",
      "signin",
      { email: { $ne: null }, password: "x" },
    ],
    ["Google sign-in without a token", "google", { email: valid.email }],
  ])("%s is 400", async (_, route, body) => {
    const res = await request(srv.server).post(`/api/auth/${route}`).send(body);
    expectJsonError(res, 400);
    expect(await prisma.user.count()).toBe(0);
  });

  // bcrypt would ignore everything after the 72nd byte
  test("a sign-up password over 72 bytes is refused with why", async () => {
    const res = await request(srv.server)
      .post("/api/auth/signup")
      .send({ ...valid, password: "Passw0rd!" + "x".repeat(64) });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error:
        "password: must be at most 72 bytes (72 plain characters, fewer with accents or emoji)",
    });
  });

  test("the message names the field and the rule", async () => {
    const res = await request(srv.server)
      .post("/api/auth/signup")
      .send({ ...valid, password: "Password1" });
    expect(res.body.error).toBe("password: must include one of @$!%*?&");
  });
});
