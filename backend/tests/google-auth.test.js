import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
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

// Google's signing key is replaced by a local one, so verifyIdToken runs its
// real signature, issuer, expiry and audience checks offline.
const pem = (key) => key.privateKey.export({ type: "pkcs8", format: "pem" });
const googleKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
const googleCert = googleKey.publicKey.export({ type: "spki", format: "pem" });
const attacker = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "test-kid";

function idToken(claims = {}, secret = pem(googleKey), algorithm = "RS256") {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      iat: now,
      exp: now + 3600,
      iss: "https://accounts.google.com",
      aud: process.env.GOOGLE_CLIENT_ID,
      sub: "google-sub-1",
      email: "victim@example.com",
      email_verified: true,
      name: "Google Name",
      ...claims,
    },
    secret,
    { algorithm, keyid: KID },
  );
}

const googleSignIn = (body) =>
  request(srv.server).post("/api/auth/google").send(body);

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

let victim;
beforeEach(async () => {
  vi.spyOn(
    OAuth2Client.prototype,
    "getFederatedSignonCertsAsync",
  ).mockResolvedValue({
    certs: {
      [KID]: googleCert,
    },
    format: "PEM",
  });
  victim = await prisma.user.create({
    data: {
      name: "Victim",
      email: "victim@example.com",
      password: "hash",
      color: "#000",
    },
  });
  return () => vi.restoreAllMocks();
});

describe("forged Google sign-in is rejected", () => {
  test.each([
    [
      "the old body with only an email and a name",
      { email: "victim@example.com", name: "Pwned" },
    ],
    ["a malformed token", { idToken: "not-a-jwt" }],
    ["a token signed by someone else", { idToken: idToken({}, pem(attacker)) }],
    ["an unsigned token", { idToken: idToken({}, null, "none") }],
    [
      "an HS256 token keyed with Google's public key",
      { idToken: idToken({}, googleCert, "HS256") },
    ],
    [
      "a token for another OAuth client",
      { idToken: idToken({ aud: "other-client.apps.googleusercontent.com" }) },
    ],
    [
      "a token from another issuer",
      { idToken: idToken({ iss: "https://evil.example.com" }) },
    ],
    ["an expired token", { idToken: idToken({ iat: 1000, exp: 2000 }) }],
    ["an unverified email", { idToken: idToken({ email_verified: false }) }],
  ])("%s", async (_, body) => {
    const res = await googleSignIn({
      ...body,
      email: "victim@example.com",
      name: "Pwned",
    });
    // A body without a token is invalid input; every token here is refused
    expect(res.status).toBe(body.idToken ? 401 : 400);
    expect(res.body.accessToken).toBeUndefined();
    expect(await prisma.user.findUnique({ where: { id: victim.id } })).toEqual(
      victim,
    );
    expect(await prisma.user.count()).toBe(1);
    expect(await redisClient.keys("jti:*")).toHaveLength(0);
  });

  test("every token is refused while GOOGLE_CLIENT_ID is unset", async () => {
    const token = idToken();
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    try {
      const res = await googleSignIn({ idToken: token });
      expect(res.status).toBe(401);
      expect(await redisClient.keys("jti:*")).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

const me = (token) =>
  request(srv.server)
    .get("/api/auth/me")
    .set("Authorization", `Bearer ${token}`);
const passwordOf = async (id) =>
  (await prisma.user.findUnique({ where: { id }, select: { password: true } }))
    .password;

describe("valid Google sign-in", () => {
  test("takes over an unverified password account", async () => {
    const res = await googleSignIn({
      idToken: idToken(),
      email: "someone-else@example.com",
      name: "Pwned",
    });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(victim.id);
    expect(
      await prisma.user.findUnique({ where: { id: victim.id } }),
    ).toMatchObject({ name: "Victim", emailVerified: true });
    expect(await passwordOf(victim.id)).toBeNull();

    const after = await me(res.body.accessToken);
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({
      id: victim.id,
      email: "victim@example.com",
    });
  });

  // Whoever signed up with the address never proved it was theirs
  test("revokes the sessions of whoever signed up with the email", async () => {
    const squatter = await createUser({ email: "squatted@example.com" });
    const socket = await connectSocket(srv, squatter.token);
    const closed = new Promise((resolve) => socket.once("disconnect", resolve));

    const res = await googleSignIn({
      idToken: idToken({ email: "squatted@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(squatter.user.id);
    await closed;
    expect((await me(squatter.token)).status).toBe(401);
    expect((await me(res.body.accessToken)).status).toBe(200);
    const signin = await request(srv.server)
      .post("/api/auth/signin")
      .send({ email: "squatted@example.com", password: TEST_PASSWORD });
    expect(signin.status).toBe(401);
  });

  test("a verified account is not reset", async () => {
    const first = await googleSignIn({ idToken: idToken() });
    const second = await googleSignIn({ idToken: idToken() });
    expect(second.status).toBe(200);
    expect((await me(first.body.accessToken)).status).toBe(200);
  });

  test("creates a user from the verified email and name", async () => {
    const res = await googleSignIn({
      idToken: idToken({ email: "new@example.com", name: "New Person" }),
    });
    expect(res.status).toBe(200);
    const user = await prisma.user.findUnique({
      where: { email: "new@example.com" },
    });
    expect(user).toMatchObject({
      id: res.body.id,
      name: "New Person",
      emailVerified: true,
    });
    expect(await prisma.user.count()).toBe(2);
  });
});

test.each([
  ["accents", "Jos\u00e9 Pe\u00f1a", "Jos\u00e9 Pe\u00f1a"],
  ["a non-Latin script and digits", "\u674e\u96f7 2", "\u674e\u96f7 2"],
  ["symbols a name may not hold", "Ann <Work> \u{1F697}", "Ann Work"],
  ["nothing usable", "\u{1F697}", "new.person"],
])("a Google name with %s still signs in", async (_, name, stored) => {
  const res = await googleSignIn({
    idToken: idToken({ email: "new.person@example.com", name }),
  });
  expect(res.status).toBe(200);
  const user = await prisma.user.findUnique({ where: { id: res.body.id } });
  expect(user.name).toBe(stored);
});

test.each([
  ["an apostrophe", "O'Brien@Acme.com", "o'brien@acme.com"],
  ["a punycode TLD", "ivan@site.xn--p1ai", "ivan@site.xn--p1ai"],
])("a Google email with %s signs in", async (_, email, stored) => {
  const res = await googleSignIn({ idToken: idToken({ email }) });
  expect(res.status).toBe(200);
  const user = await prisma.user.findUnique({ where: { id: res.body.id } });
  expect(user.email).toBe(stored);
});

test("a Google email with markup is refused", async () => {
  const res = await googleSignIn({
    idToken: idToken({ email: "<b>x@y.com</b>" }),
  });
  expect(res.status).toBe(400);
  expect(res.body.error).toBe("The Google account has no usable email");
  expect(await prisma.user.count()).toBe(1);
});

test("a Google email in another case signs in to the same account", async () => {
  const res = await googleSignIn({
    idToken: idToken({ email: "Victim@Example.COM" }),
  });
  expect(res.status).toBe(200);
  expect(res.body.id).toBe(victim.id);
  expect(await prisma.user.count()).toBe(1);
});

test("the email-only token endpoint is gone", async () => {
  const res = await request(srv.server)
    .post("/api/auth/get-token")
    .send({ email: "victim@example.com" });
  expect(res.status).toBe(404);
  expect(await redisClient.keys("jti:*")).toHaveLength(0);
});
